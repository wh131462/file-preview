import { inject, provide, computed, ref, watch, onBeforeUnmount, type ComputedRef, type Ref } from 'vue';
import type {
  Fetcher,
  FileLoader,
  PreviewFile,
} from '@eternalheart/file-preview-core';
import {
  createFetcher,
  getFileType,
  isInlineResourceUrl,
  resolveConsumableUrl,
} from '@eternalheart/file-preview-core';

export interface RequestContextValue {
  fetcher: Fetcher;
  loadFile?: FileLoader;
}

const REQUEST_KEY = Symbol('file-preview:request');

export function provideRequestContext(
  options: {
    loadFile?: FileLoader;
    onRequestError?: (url: string, error: unknown) => void;
  } | (() => {
    loadFile?: FileLoader;
    onRequestError?: (url: string, error: unknown) => void;
  }),
) {
  const value = computed<RequestContextValue>(() => {
    const opts = typeof options === 'function' ? options() : options;
    return {
      // 组件层不再接受 requestInit / requestHandler：内部 fetcher 只做普通请求与错误包装
      fetcher: createFetcher({ onRequestError: opts.onRequestError }),
      loadFile: opts.loadFile,
    };
  });
  provide(REQUEST_KEY, value);
  return value;
}

function defaultContext(): RequestContextValue {
  return { fetcher: (url, init) => fetch(url, init) };
}

/**
 * 获取请求上下文。
 *
 * Vue 的 `inject` 只读取父级 provides，同组件内先 `provide` 再 `inject` 拿不到自身值；
 * 因此组件内如需使用自己 provide 的上下文，必须通过 `context` 显式传入。
 */
export function useRequestContext(
  context?: ComputedRef<RequestContextValue>,
): ComputedRef<RequestContextValue> {
  if (context) return context;
  const injected = inject<ComputedRef<RequestContextValue> | undefined>(REQUEST_KEY, undefined);
  if (injected) return injected;
  return computed(() => defaultContext());
}

export function useFetcher(): ComputedRef<Fetcher> {
  const ctx = useRequestContext();
  return computed(() => ctx.value.fetcher);
}

/**
 * 解析 file 的可消费 URL：
 * - 配置了 loadFile 且是远程可预览文件：由宿主取数，Blob 转 blob: URL，`{ url }` 直接使用；
 * - 其余：直接派生自 file.url（不入 ref，避免切换文件时残留旧值）
 *
 * onError 用于把取数失败上报给宿主（默认仍回退原 URL 继续尝试）。
 */
export function useResolvedUrl(
  file: Ref<PreviewFile | undefined>,
  onError?: (error: unknown) => void,
  context?: ComputedRef<RequestContextValue>,
): ComputedRef<string> {
  // FilePreviewContent 在同组件内 provide 请求上下文，自身 inject 读不到，需显式传入
  const ctx = useRequestContext(context);
  const blobUrlRef = ref<string>('');
  let createdBlobUrl: string | null = null;

  const cleanup = () => {
    if (createdBlobUrl) {
      URL.revokeObjectURL(createdBlobUrl);
      createdBlobUrl = null;
    }
  };

  // 只把「是否配置了 loadFile」作为依赖；函数引用每次父级渲染都可能变化，
  // 不能仅因引用变化就重新取数。
  const hasLoader = computed(() => !!ctx.value.loadFile);

  watch(
    [() => file.value?.id ?? '', () => file.value?.url ?? '', hasLoader],
    async ([, , loaderOn], _old, onCleanup) => {
      // 回调内读取 ctx 属于非追踪读取，拿到最新实现
      const f = file.value;
      const { loadFile } = ctx.value;
      const useLoader = !!(
        loaderOn &&
        f &&
        !f.file &&
        !isInlineResourceUrl(f.url) &&
        getFileType(f) !== 'unsupported'
      );
      if (!f || !useLoader) {
        cleanup();
        blobUrlRef.value = '';
        return;
      }
      let cancelled = false;
      const controller = new AbortController();
      onCleanup(() => {
        cancelled = true;
        controller?.abort();
      });
      blobUrlRef.value = '';
      try {
        const resolved = await loadFile!(f, { signal: controller.signal }).then(
          resolveConsumableUrl,
        );
        if (cancelled) {
          resolved.revoke?.();
          return;
        }
        cleanup();
        if (resolved.revoke) {
          createdBlobUrl = resolved.url;
        }
        blobUrlRef.value = resolved.url;
      } catch (err) {
        if (!cancelled) {
          console.error('[file-preview] resolve file source failed:', err);
          onError?.(err);
          blobUrlRef.value = f.url;
        }
      }
    },
    { immediate: true },
  );

  onBeforeUnmount(cleanup);

  // 同步派生：非取数模式始终直接返回 file.url，确保切换文件时不会残留上一帧的 URL
  return computed(() => {
    const f = file.value;
    if (!f) return '';
    const useLoader = !!(
      hasLoader.value &&
      !f.file &&
      !isInlineResourceUrl(f.url) &&
      getFileType(f) !== 'unsupported'
    );
    if (!useLoader) return f.url;
    return blobUrlRef.value;
  });
}
