import type { PreviewFile } from '../types';
import type { RendererBridge } from './bridge';
import type {
  NativeInstanceChange,
  RendererController,
  RendererEvent,
  RendererEventSource,
  RendererId,
  SubscribeOptions,
} from './types';

/** Hub 运行上下文：由框架层在文件/索引变化时更新。 */
export interface RendererEventHubContext {
  file: PreviewFile | null;
  index: number;
  /** ZIP 嵌套路径；顶层不传 */
  path?: string[];
}

export interface RendererEventHubOptions {
  /** 开发环境下校验事件名约定 */
  dev?: boolean;
  /** 事件回放缓存上限（按 (renderer, type) 计数） */
  maxCachedEvents?: number;
}

type DispatchInput = {
  renderer: RendererId;
  type: string;
  source: RendererEventSource;
  generation: number;
  payload?: unknown;
};

interface Subscription {
  type: string | null;
  callback: (event: RendererEvent) => void;
  throttle: number;
  lastAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  pending: RendererEvent | null;
}

/**
 * 渲染器事件 Hub。
 * - 宿主订阅入口（`on` / `onAny`），生命周期与组件实例一致；
 * - 渲染器桥通过 `connect` 接入，通过 `dispatch` 派发；
 * - 负责代次校验、回放缓存、节流与订阅者异常隔离。
 */
export interface RendererEventHub {
  on: <P = unknown>(
    type: string,
    callback: (event: RendererEvent<P>) => void,
    options?: SubscribeOptions,
  ) => () => void;
  onAny: <P = unknown>(
    callback: (event: RendererEvent<P>) => void,
    options?: SubscribeOptions,
  ) => () => void;
  /** 更新文件上下文；文件变化时清空回放缓存 */
  configure: (context: RendererEventHubContext) => void;
  /** 渲染器桥接入，返回断开函数 */
  connect: (bridge: RendererBridge<unknown>) => () => void;
  /** 渲染器桥的派发出口 */
  dispatch: (event: DispatchInput) => void;
  /** ZIP 嵌套等场景直接转发已构造好的事件 */
  forward: (event: RendererEvent) => void;
  /** 分配单调递增的原生实例代次（跨桥共享） */
  allocateGeneration: () => number;
  hasSubscribers: (renderer: RendererId, type?: string) => boolean;
  getBridge: () => RendererBridge<unknown> | null;
  getState: <T = unknown>() => Readonly<T> | null;
  getNativeInstance: <T = unknown>() => T | null;
  getController: () => RendererController | null;
  onNativeInstanceChange: (
    callback: (change: NativeInstanceChange) => void,
  ) => () => void;
  dispose: () => void;
}

function contextKey(context: RendererEventHubContext): string {
  return `${context.index}|${context.file?.url ?? ''}`;
}

/**
 * 创建渲染器事件 Hub（框架无关）。
 * 每个预览组件实例一个 Hub，不跨实例共享。
 */
export function createRendererEventHub(
  options: RendererEventHubOptions = {},
): RendererEventHub {
  const maxCachedEvents = options.maxCachedEvents ?? 32;
  const subscriptions: Subscription[] = [];
  const cache = new Map<string, RendererEvent>();
  const nativeChangeListeners = new Set<(change: NativeInstanceChange) => void>();
  const warnedTypes = new Set<string>();

  let context: RendererEventHubContext = { file: null, index: 0 };
  let lastContextKey = '';
  let activeBridge: RendererBridge<unknown> | null = null;
  let generationCounter = 0;
  let activeCleanup: (() => void) | null = null;
  let disposed = false;

  const deliverNow = (subscription: Subscription, event: RendererEvent) => {
    try {
      subscription.callback(event);
    } catch (error) {
      console.error('[file-preview] renderer event subscriber failed:', error);
    }
  };

  const deliver = (subscription: Subscription, event: RendererEvent) => {
    const { throttle } = subscription;
    if (throttle > 0) {
      const wait = throttle - (Date.now() - subscription.lastAt);
      if (wait > 0) {
        subscription.pending = event;
        if (!subscription.timer) {
          subscription.timer = setTimeout(() => {
            const pending = subscription.pending;
            subscription.pending = null;
            subscription.timer = null;
            if (!pending) return;
            subscription.lastAt = Date.now();
            deliverNow(subscription, pending);
          }, wait);
        }
        return;
      }
      subscription.lastAt = Date.now();
    }
    deliverNow(subscription, event);
  };

  const cachedKey = (event: RendererEvent) => `${event.renderer}|${event.type}`;

  const remember = (event: RendererEvent) => {
    const key = cachedKey(event);
    cache.delete(key);
    cache.set(key, event);
    while (cache.size > maxCachedEvents) {
      const oldest = cache.keys().next();
      if (oldest.done) break;
      cache.delete(oldest.value);
    }
  };

  const publish = (event: RendererEvent) => {
    if (disposed) return;
    remember(event);
    for (const subscription of [...subscriptions]) {
      if (subscription.type !== null && subscription.type !== event.type) continue;
      deliver(subscription, event);
    }
  };

  const disposeSubscription = (subscription: Subscription) => {
    const index = subscriptions.indexOf(subscription);
    if (index < 0) return;
    subscriptions.splice(index, 1);
    if (subscription.timer) {
      clearTimeout(subscription.timer);
      subscription.timer = null;
    }
    subscription.pending = null;
  };

  const subscribe = (
    type: string | null,
    callback: (event: RendererEvent) => void,
    subscribeOptions: SubscribeOptions = {},
  ): (() => void) => {
    if (disposed) return () => {};

    const existing = subscriptions.find(
      (item) => item.type === type && item.callback === callback,
    );
    if (existing) {
      return () => disposeSubscription(existing);
    }

    const subscription: Subscription = {
      type,
      callback,
      throttle:
        typeof subscribeOptions.throttle === 'number' && subscribeOptions.throttle > 0
          ? subscribeOptions.throttle
          : 0,
      lastAt: 0,
      timer: null,
      pending: null,
    };
    subscriptions.push(subscription);

    if (subscribeOptions.replay && activeBridge) {
      if (type === null) {
        for (const event of cache.values()) deliverNow(subscription, event);
      } else {
        const cached = cache.get(`${activeBridge.renderer}|${type}`);
        if (cached) deliverNow(subscription, cached);
      }
    }

    return () => disposeSubscription(subscription);
  };

  const dispatch = (input: DispatchInput) => {
    if (disposed) return;
    const bridge = activeBridge;
    if (!bridge) return;
    // 代次校验：旧桥或旧代次的迟到事件直接丢弃
    if (bridge.renderer !== input.renderer) return;
    if (bridge.getGeneration() !== input.generation) return;
    if (!context.file) return;

    if (options.dev && !input.type.startsWith(`${input.renderer}:`)) {
      if (!warnedTypes.has(input.type)) {
        warnedTypes.add(input.type);
        console.warn(
          `[file-preview] renderer event "${input.type}" should be named "${input.renderer}:<name>"`,
        );
      }
    }

    publish({
      renderer: input.renderer,
      type: input.type,
      source: input.source,
      generation: input.generation,
      file: context.file,
      index: context.index,
      ...(context.path ? { path: context.path } : {}),
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
    });
  };

  const hub: RendererEventHub = {
    on: (type, callback, subscribeOptions) =>
      subscribe(type, callback as (event: RendererEvent) => void, subscribeOptions),
    onAny: (callback, subscribeOptions) =>
      subscribe(null, callback as (event: RendererEvent) => void, subscribeOptions),
    configure: (next) => {
      const key = contextKey(next);
      if (key !== lastContextKey) {
        lastContextKey = key;
        cache.clear();
      }
      context = next;
    },
    connect: (bridge) => {
      if (disposed) return () => {};
      if (activeCleanup) {
        activeCleanup();
        activeCleanup = null;
      }
      activeBridge = bridge;
      const off = bridge.onNativeChange((change) => {
        // 换代次后旧代事件的回放缓存失效，避免 replay 到已销毁实例的状态
        for (const [key, event] of cache) {
          if (event.renderer === change.renderer && event.generation !== change.generation) {
            cache.delete(key);
          }
        }
        for (const listener of [...nativeChangeListeners]) {
          try {
            listener(change);
          } catch (error) {
            console.error('[file-preview] native instance listener failed:', error);
          }
        }
      });
      const cleanup = () => {
        off();
        if (activeBridge === bridge) activeBridge = null;
      };
      activeCleanup = cleanup;
      return cleanup;
    },
    dispatch,
    forward: (event) => {
      if (disposed) return;
      publish(event);
    },
    allocateGeneration: () => {
      generationCounter += 1;
      return generationCounter;
    },
    hasSubscribers: (renderer, type) =>
      subscriptions.some((subscription) => {
        if (subscription.type === null) return true;
        if (type !== undefined) return subscription.type === type;
        return subscription.type.startsWith(`${renderer}:`);
      }),
    getBridge: () =>
      !disposed && activeBridge && !activeBridge.isDisposed() ? activeBridge : null,
    getState: <T = unknown>() => {
      if (disposed) return null;
      return activeBridge && !activeBridge.isDisposed()
        ? (activeBridge.getState() as unknown as Readonly<T>)
        : null;
    },
    getNativeInstance: <T = unknown>() =>
      !disposed && activeBridge && !activeBridge.isDisposed()
        ? (activeBridge.getNativeInstance() as unknown as T | null)
        : null,
    getController: () =>
      !disposed && activeBridge && !activeBridge.isDisposed()
        ? activeBridge.getController()
        : null,
    onNativeInstanceChange: (callback) => {
      nativeChangeListeners.add(callback);
      return () => {
        nativeChangeListeners.delete(callback);
      };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (activeCleanup) {
        activeCleanup();
        activeCleanup = null;
      }
      activeBridge?.dispose();
      activeBridge = null;
      for (const subscription of [...subscriptions]) {
        disposeSubscription(subscription);
      }
      cache.clear();
      nativeChangeListeners.clear();
    },
  };

  return hub;
}

/** 空实现：未接入 Hub 时保证调用安全。 */
export function createNoopRendererEventHub(): RendererEventHub {
  const noop = () => () => {};
  return {
    on: noop as RendererEventHub['on'],
    onAny: noop as RendererEventHub['onAny'],
    configure: () => {},
    connect: () => () => {},
    dispatch: () => {},
    forward: () => {},
    allocateGeneration: () => 0,
    hasSubscribers: () => false,
    getBridge: () => null,
    getState: () => null,
    getNativeInstance: () => null,
    getController: () => null,
    onNativeInstanceChange: noop as RendererEventHub['onNativeInstanceChange'],
    dispose: () => {},
  };
}
