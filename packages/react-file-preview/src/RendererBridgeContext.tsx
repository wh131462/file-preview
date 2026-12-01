import React, { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import {
  createNoopRendererBridge,
  type PreviewRendererAccessor,
  type RendererBridge,
  type RendererBridgeSpec,
  type RendererController,
  type RendererEvent,
  type SubscribeOptions,
} from '@eternalheart/file-preview-core';

/**
 * 渲染器桥通道：由 `FilePreviewContent` 提供。
 * 渲染器通过 `useRendererBridge` 声明桥接契约，宿主通过 ref 使用统一 accessor。
 */
export interface RendererBridgeContextValue {
  createBridge: <S>(spec: RendererBridgeSpec<S>) => RendererBridge<S>;
  /** 把桥接入当前 Hub（卸载时断开） */
  connect: (bridge: RendererBridge<unknown>) => () => void;
  /** ZIP 嵌套等场景：把内层事件转发到外层 Hub */
  forward: (event: RendererEvent) => void;
}

const RendererBridgeContext = createContext<RendererBridgeContextValue | null>(null);

export const RendererBridgeProvider: React.FC<{
  value: RendererBridgeContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <RendererBridgeContext.Provider value={value}>{children}</RendererBridgeContext.Provider>
);

/**
 * 渲染器侧使用：声明桥接契约并拿到桥实例。
 * 桥对象在组件生命周期内稳定；原生实例代次由渲染器自己 `setNative`。
 */
export function useRendererBridge<S>(spec: RendererBridgeSpec<S>): RendererBridge<S> {
  const context = useContext(RendererBridgeContext);
  const specRef = useRef(spec);
  specRef.current = spec;

  const bridgeRef = useRef<RendererBridge<S> | null>(null);
  if (!bridgeRef.current) {
    // 委托到最新 spec，避免每次渲染重建桥或让旧闭包捕获过期状态
    const delegate: RendererBridgeSpec<S> = {
      id: spec.id,
      getState: () => specRef.current.getState(),
      attach: (ctx) => specRef.current.attach(ctx),
      destroyNative: (native) => specRef.current.destroyNative?.(native),
      getController: () => specRef.current.getController?.() ?? null,
    };
    bridgeRef.current = context
      ? context.createBridge(delegate)
      : createNoopRendererBridge(delegate);
  }
  const bridge = bridgeRef.current;

  useEffect(() => {
    if (!context) return;
    // StrictMode 下 effect 会执行两次：断开后重新接入即可，桥对象本身不销毁
    return context.connect(bridge as RendererBridge<unknown>);
  }, [context, bridge]);

  useEffect(() => {
    return () => {
      bridge.releaseNative();
    };
  }, [bridge]);

  return bridge;
}

/** 转发内层预览事件到外层 Hub（ZIP 嵌套使用）。 */
export function useRendererEventForwarder(): (event: RendererEvent) => void {
  const context = useContext(RendererBridgeContext);
  return useCallback(
    (event: RendererEvent) => {
      context?.forward(event);
    },
    [context],
  );
}

export const NOOP_UNSUBSCRIBE = () => {};

/**
 * 转发型 accessor：所有方法延迟读取内部 accessor，
 * 保证 forwardRef 句柄在 Hub 就绪前后都可用。
 */
export function createAccessorProxy(
  getAccessor: () => PreviewRendererAccessor | null,
): PreviewRendererAccessor {
  return {
    on: <P = unknown>(
      type: string,
      callback: (event: RendererEvent<P>) => void,
      options?: SubscribeOptions,
    ) => getAccessor()?.on(type, callback, options) ?? NOOP_UNSUBSCRIBE,
    onAny: <P = unknown>(
      callback: (event: RendererEvent<P>) => void,
      options?: SubscribeOptions,
    ) => getAccessor()?.onAny(callback, options) ?? NOOP_UNSUBSCRIBE,
    getRendererId: () => getAccessor()?.getRendererId() ?? null,
    getState: <T = unknown>() => getAccessor()?.getState<T>() ?? null,
    getNativeInstance: <T = unknown>() => getAccessor()?.getNativeInstance<T>() ?? null,
    onNativeInstanceChange: (callback) =>
      getAccessor()?.onNativeInstanceChange(callback) ?? NOOP_UNSUBSCRIBE,
    getController: <T extends RendererController = RendererController>() =>
      getAccessor()?.getController<T>() ?? null,
  };
}

/** 供 Content 复用：创建 Hub 时统一关闭开发期校验。 */
export function isRendererBridgeDev(): boolean {
  const meta = import.meta as unknown as { env?: { DEV?: boolean } };
  return meta.env?.DEV === true;
}

export { RendererBridgeContext };
