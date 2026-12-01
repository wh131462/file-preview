import type { PreviewFile } from '../types';
import type {
  AttachContext,
  NativeInstanceChange,
  RendererAttachHook,
  RendererBridgeSpec,
  RendererController,
  RendererEventSource,
  RendererId,
} from './types';

/** 桥的派发出口，由框架层接到 Hub。 */
export interface BridgeSink {
  dispatch: (event: {
    renderer: RendererId;
    type: string;
    source: RendererEventSource;
    generation: number;
    payload?: unknown;
  }) => void;
  hasSubscribers: (renderer: RendererId, type?: string) => boolean;
}

export interface RendererBridgeOptions {
  /** 派发出口 */
  sink: BridgeSink;
  /** 当前文件（随文件切换读取最新值） */
  getFile: () => PreviewFile | null;
  /** 宿主追加的 attach 钩子（读取最新值，避免重建） */
  getHostAttach?: () => RendererAttachHook | undefined;
  /** 代次分配器；由 Hub 提供时保证跨桥单调递增 */
  allocateGeneration?: () => number;
}

/**
 * 渲染器桥：管理原生实例代次、attach/cleanup 与事件派发。
 * 渲染器只需实现 `RendererBridgeSpec`，代次、销毁、异常隔离由本模块负责。
 */
export interface RendererBridge<S = unknown> {
  readonly renderer: RendererId;
  getState: () => Readonly<S>;
  getNativeInstance: () => unknown | null;
  getGeneration: () => number;
  getController: () => RendererController | null;
  /** 建立新代次原生实例：清理旧代、销毁旧实例、执行 attach */
  setNative: (native: unknown | null, container?: HTMLElement | null) => void;
  /** 释放当前代次（不产生新代次） */
  releaseNative: () => void;
  /** 派发事件；卸载后自动失效 */
  emit: (type: string, payload?: unknown, source?: RendererEventSource) => void;
  /** 代次变化订阅 */
  onNativeChange: (callback: (change: NativeInstanceChange) => void) => () => void;
  /** 是否已释放 */
  isDisposed: () => boolean;
  /** 组件卸载时调用 */
  dispose: () => void;
}

const EMPTY_SIGNAL = {
  aborted: false,
  reason: undefined,
  onabort: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => false,
  throwIfAborted: () => {},
} as unknown as AbortSignal;

function warn(message: string, error: unknown): void {
  console.error(`[file-preview] ${message}`, error);
}

/**
 * 创建渲染器桥。
 * 生命周期：create → setNative（可多次，每次一代）→ releaseNative / dispose。
 */
export function createRendererBridge<S>(
  spec: RendererBridgeSpec<S>,
  options: RendererBridgeOptions,
): RendererBridge<S> {
  let generation = 0;
  let native: unknown | null = null;
  let controller: AbortController | null = null;
  let cleanups: Array<() => void> = [];
  let disposed = false;
  const nativeChangeListeners = new Set<(change: NativeInstanceChange) => void>();

  const notifyNativeChange = () => {
    const change: NativeInstanceChange = { renderer: spec.id, generation };
    for (const listener of [...nativeChangeListeners]) {
      try {
        listener(change);
      } catch (error) {
        warn('renderer native change listener failed', error);
      }
    }
  };

  const runCleanups = () => {
    const pending = cleanups;
    cleanups = [];
    for (const cleanup of pending.reverse()) {
      try {
        cleanup();
      } catch (error) {
        warn('renderer attach cleanup failed', error);
      }
    }
    if (controller) {
      try {
        controller.abort();
      } catch (error) {
        warn('renderer attach abort failed', error);
      }
      controller = null;
    }
  };

  const destroyNative = () => {
    if (native === null) return;
    const current = native;
    native = null;
    try {
      spec.destroyNative?.(current);
    } catch (error) {
      warn('renderer native destroy failed', error);
    }
  };

  const emit = (
    type: string,
    payload?: unknown,
    source: RendererEventSource = 'native',
  ) => {
    if (disposed) return;
    options.sink.dispatch({
      renderer: spec.id,
      type,
      source,
      generation,
      payload,
    });
  };

  const setNative = (next: unknown | null, nextContainer: HTMLElement | null = null) => {
    if (disposed) return;

    runCleanups();
    destroyNative();

    native = next;
    generation = options.allocateGeneration
      ? options.allocateGeneration()
      : generation + 1;
    controller =
      typeof AbortController === 'function' ? new AbortController() : null;

    const ctx: AttachContext<S> = {
      renderer: spec.id,
      generation,
      native: next,
      container: nextContainer,
      state: spec.getState(),
      file: options.getFile(),
      signal: controller ? controller.signal : EMPTY_SIGNAL,
      emit,
      hasSubscribers: (type) => options.sink.hasSubscribers(spec.id, type),
    };

    try {
      const cleanup = spec.attach(ctx);
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    } catch (error) {
      warn('renderer attach failed', error);
    }

    const hostAttach = options.getHostAttach?.();
    if (typeof hostAttach === 'function') {
      try {
        const cleanup = hostAttach(ctx);
        if (typeof cleanup === 'function') cleanups.push(cleanup);
      } catch (error) {
        warn('host renderer attach failed', error);
      }
    }

    notifyNativeChange();
  };

  const releaseNative = () => {
    runCleanups();
    destroyNative();
  };

  return {
    renderer: spec.id,
    getState: () => spec.getState(),
    getNativeInstance: () => native,
    getGeneration: () => generation,
    getController: () => spec.getController?.() ?? null,
    isDisposed: () => disposed,
    setNative,
    releaseNative,
    emit,
    onNativeChange: (callback) => {
      nativeChangeListeners.add(callback);
      return () => {
        nativeChangeListeners.delete(callback);
      };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      releaseNative();
      nativeChangeListeners.clear();
    },
  };
}

/** 未接入桥通道时的占位实现，保证渲染器可无条件调用。 */
export function createNoopRendererBridge<S>(
  spec: RendererBridgeSpec<S>,
): RendererBridge<S> {
  return createRendererBridge<S>(spec, {
    sink: {
      dispatch: () => {},
      hasSubscribers: () => false,
    },
    getFile: () => null,
  });
}
