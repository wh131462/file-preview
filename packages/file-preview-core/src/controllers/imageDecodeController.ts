import type { PreviewReporter } from '../events';
import { PreviewError, translateError } from '../i18n';
import type { Translator } from '../i18n/types';
import { detectImageFormat, getLoaderForMimeType } from '../loaders/registry';
import type { ImageDecoder } from '../loaders/types';
import type { Fetcher, PreviewFile } from '../types';
import { decodeInWorker, shouldUseWorker } from '../workers/workerClient';

export interface ImageDecodeState {
  imageSrc: string;
  decoding: boolean;
  decodeProgress: number;
  decodeError: string | null;
  currentPage: number;
  totalPages: number;
}

export interface ImageDecodeControllerDeps {
  getFetcher: () => Fetcher;
  getTranslator: () => Translator;
  reporter?: PreviewReporter;
  /** 多页图片（如 TIFF）LRU 缓存上限，默认 10 页 */
  maxCachePages?: number;
}

export interface ImageDecodeController {
  getState(): Readonly<ImageDecodeState>;
  subscribe(listener: (state: Readonly<ImageDecodeState>) => void): () => void;
  load(url: string, file?: PreviewFile | File): Promise<void>;
  goToPage(page: number): Promise<void>;
  cancel(): void;
  dispose(): void;
}

function isAbortError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { name, code } = err as { name?: unknown; code?: unknown };
  return name === 'AbortError' || code === 'ABORT_ERR';
}

function toObjectUrl(decoded: Blob | string): { url: string; created: boolean } {
  if (typeof decoded === 'string') {
    return { url: decoded, created: false };
  }
  return { url: URL.createObjectURL(decoded), created: true };
}

/**
 * 创建图片解码控制器（框架无关）：
 * 统一管理格式检测、Worker/主线程解码、多页 TIFF LRU 缓存、代次取消与 Blob URL 释放。
 */
export function createImageDecodeController(
  deps: ImageDecodeControllerDeps,
): ImageDecodeController {
  const maxCachePages = deps.maxCachePages ?? 10;

  let state: ImageDecodeState = {
    imageSrc: '',
    decoding: false,
    decodeProgress: 0,
    decodeError: null,
    currentPage: 1,
    totalPages: 1,
  };

  let generation = 0;
  let pageToken = 0;
  let abortController: AbortController | null = null;
  let activeBlobUrl: string | null = null;
  let cachedFileBlob: Blob | null = null;
  let cachedLoader: ImageDecoder | null = null;
  const pageCache = new Map<number, string>();
  const listeners = new Set<(next: Readonly<ImageDecodeState>) => void>();

  const setState = (patch: Partial<ImageDecodeState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener(state));
  };

  const revokeAllBlobs = () => {
    if (activeBlobUrl) {
      URL.revokeObjectURL(activeBlobUrl);
      activeBlobUrl = null;
    }
    pageCache.forEach((cachedUrl) => URL.revokeObjectURL(cachedUrl));
    pageCache.clear();
    cachedFileBlob = null;
    cachedLoader = null;
  };

  const abortPending = () => {
    generation += 1;
    pageToken += 1;
    abortController?.abort();
    abortController = null;
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    cancel() {
      abortPending();
    },
    dispose() {
      abortPending();
      revokeAllBlobs();
      listeners.clear();
    },
    async load(url, file) {
      abortPending();
      const currentGen = generation;
      const controller = new AbortController();
      abortController = controller;
      const isCurrent = () => currentGen === generation;

      deps.reporter?.begin(url);

      // 重置状态：清空 src 以避免上一张图片的 onLoad/onError 误触发到新文件
      revokeAllBlobs();
      setState({
        imageSrc: '',
        decoding: false,
        decodeProgress: 0,
        decodeError: null,
        currentPage: 1,
        totalPages: 1,
      });

      if (!file) {
        if (isCurrent()) {
          setState({ imageSrc: url });
        }
        return;
      }

      try {
        const mimeType = await detectImageFormat(file);
        if (!isCurrent()) return;

        const loader = await getLoaderForMimeType(mimeType);
        if (!isCurrent()) return;

        if (!loader || !(await loader.needsDecode(mimeType))) {
          if (isCurrent()) {
            setState({ imageSrc: url });
          }
          return;
        }
        if (!isCurrent()) return;

        setState({ decoding: true });

        let fileBlob: Blob;
        if (file instanceof Blob) {
          fileBlob = file;
        } else if (file.file instanceof Blob) {
          fileBlob = file.file;
        } else {
          const response = await deps.getFetcher()(url, { signal: controller.signal });
          if (!response.ok) throw new PreviewError('file.load_failed');
          fileBlob = await response.blob();
        }
        if (!isCurrent()) return;

        cachedFileBlob = fileBlob;
        cachedLoader = loader;

        if (loader.getMetadata) {
          try {
            const metadata = await loader.getMetadata(fileBlob);
            if (isCurrent() && metadata.pageCount && metadata.pageCount > 1) {
              setState({ totalPages: metadata.pageCount });
            }
          } catch {
            // 忽略元数据获取失败
          }
        }
        if (!isCurrent()) return;

        const decodeOptions = {
          page: 1,
          fullQuality: false,
          onProgress: (percent: number) => {
            if (isCurrent()) {
              setState({ decodeProgress: percent });
            }
          },
        };

        // HEIC/RAW/PSD 等耗时格式优先在 Worker 中解码；
        // Worker 消息不能传递回调函数，仅传递可结构化克隆的选项，失败时回退主线程。
        let decodedBlob: Blob | string;
        if (shouldUseWorker(mimeType)) {
          try {
            decodedBlob = await decodeInWorker(
              mimeType,
              await fileBlob.arrayBuffer(),
              { page: 1, fullQuality: false },
            );
          } catch {
            if (!isCurrent()) return;
            decodedBlob = await loader.decode(fileBlob, decodeOptions);
          }
        } else {
          decodedBlob = await loader.decode(fileBlob, decodeOptions);
        }

        if (!isCurrent()) return;

        const { url: blobUrl, created } = toObjectUrl(decodedBlob);
        if (!isCurrent()) {
          if (created) URL.revokeObjectURL(blobUrl);
          return;
        }

        activeBlobUrl = created ? blobUrl : null;
        if (created) {
          pageCache.set(1, blobUrl);
        }
        setState({ imageSrc: blobUrl, decoding: false });
      } catch (err: unknown) {
        if (!isCurrent() || isAbortError(err)) return;
        const t = deps.getTranslator();
        setState({
          decodeError: translateError(t, err) || t('image.decode_failed'),
          decoding: false,
        });
        deps.reporter?.error(err);
      } finally {
        if (abortController === controller) {
          abortController = null;
        }
      }
    },
    async goToPage(page) {
      if (!cachedFileBlob || !cachedLoader) return;
      if (page < 1 || page > state.totalPages) return;

      const currentGen = generation;
      const currentToken = ++pageToken;
      const isCurrent = () => currentGen === generation && currentToken === pageToken;

      const cached = pageCache.get(page);
      if (cached) {
        setState({ currentPage: page, imageSrc: cached });
        return;
      }

      setState({ decoding: true });
      try {
        const decodedBlob = await cachedLoader.decode(cachedFileBlob, { page });
        if (!isCurrent()) return;

        const { url: blobUrl, created } = toObjectUrl(decodedBlob);
        if (!isCurrent()) {
          if (created) URL.revokeObjectURL(blobUrl);
          return;
        }

        if (created) {
          if (pageCache.size >= maxCachePages) {
            const firstKey = pageCache.keys().next().value;
            if (firstKey !== undefined) {
              const oldUrl = pageCache.get(firstKey);
              if (oldUrl) URL.revokeObjectURL(oldUrl);
              pageCache.delete(firstKey);
            }
          }
          pageCache.set(page, blobUrl);
        }

        setState({
          currentPage: page,
          imageSrc: blobUrl,
          decoding: false,
        });
      } catch (err: unknown) {
        if (!isCurrent()) return;
        const t = deps.getTranslator();
        setState({
          decodeError: translateError(t, err) || t('image.page_decode_failed'),
          decoding: false,
        });
        deps.reporter?.error(err, 'render');
      }
    },
  };
}
