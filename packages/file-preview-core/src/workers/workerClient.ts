import { PreviewError } from '../i18n';
import type { DecodeOptions } from '../loaders/types';
import type { DecodeResponse } from './imageDecoder.worker';

type WorkerFactory = () => Worker;

// Worker 工厂按需动态加载：内联 Worker 体积大，不能进入主入口 chunk。
let workerFactoryPromise: Promise<WorkerFactory> | null = null;

function loadWorkerFactory(): Promise<WorkerFactory> {
  if (!workerFactoryPromise) {
    workerFactoryPromise = import('./imageDecoderWorkerFactory')
      .then((m) => m.createImageDecoderWorker)
      .catch((err) => {
        // 加载失败（如 chunk 网络错误）不缓存，允许下次重试
        workerFactoryPromise = null;
        throw err;
      });
  }
  return workerFactoryPromise;
}

/**
 * 应该使用 Worker 解码的 MIME 类型（耗时较长的格式）
 */
const WORKER_DECODE_TYPES = new Set([
  'image/heic',
  'image/heif',
  'image/x-canon-cr2',
  'image/x-nikon-nef',
  'image/x-sony-arw',
  'image/x-adobe-dng',
  'image/x-fuji-raf',
  'image/x-olympus-orf',
  'image/vnd.adobe.photoshop',
]);

/**
 * 检测某 MIME 类型是否适合在 Worker 中解码
 */
export function shouldUseWorker(mimeType: string): boolean {
  return WORKER_DECODE_TYPES.has(mimeType);
}

/**
 * 在 Web Worker 中解码图片
 *
 * @param mimeType MIME 类型
 * @param buffer 原始文件 ArrayBuffer
 * @param options 解码选项
 * @returns 解码后的 Blob
 */
export async function decodeInWorker(
  mimeType: string,
  buffer: ArrayBuffer,
  options?: DecodeOptions
): Promise<Blob> {
  let createWorker: WorkerFactory;
  try {
    createWorker = await loadWorkerFactory();
  } catch (err: any) {
    throw new PreviewError('image.worker_create_failed', undefined, err || new PreviewError('common.unknown_error'));
  }

  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = createWorker();
    } catch (err: any) {
      reject(new PreviewError('image.worker_create_failed', undefined, err || new PreviewError('common.unknown_error')));
      return;
    }

    const requestId = Math.random().toString(36).slice(2);

    const handleMessage = (event: MessageEvent<DecodeResponse>) => {
      const response = event.data;
      if (response.id !== requestId) return;

      if (response.success) {
        const blob = new Blob([response.data], { type: response.mimeType });
        cleanup();
        resolve(blob);
      } else {
        cleanup();
        const detail = response.error;
        reject(detail && typeof detail === 'object' && 'key' in detail
          ? new PreviewError(detail.key, detail.params, detail.detail)
          : new PreviewError('image.decode_failed', undefined, detail));
      }
    };

    const handleError = (event: ErrorEvent) => {
      cleanup();
      reject(new PreviewError('image.worker_crashed', undefined, event.message || new PreviewError('image.out_of_memory')));
    };

    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      worker.terminate();
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    // 传输 buffer 所有权以避免拷贝
    worker.postMessage(
      { id: requestId, mimeType, buffer, options },
      [buffer]
    );
  });
}
