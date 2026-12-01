import { inject, onBeforeUnmount, provide, type InjectionKey } from 'vue';
import {
  createNoopRendererBridge,
  type RendererBridge,
  type RendererBridgeSpec,
  type RendererEvent,
} from '@eternalheart/file-preview-core';

/**
 * 渲染器桥通道：由 `FilePreviewContent` 提供，内置渲染器通过 `useRendererBridge` 接入。
 * 旧版本（未提供通道）时回退到 no-op，保证渲染器可无条件调用。
 */
export interface RendererBridgeProvider {
  createBridge: <S>(spec: RendererBridgeSpec<S>) => RendererBridge<S>;
  /** ZIP 嵌套等场景：把内层事件转发到外层 Hub */
  forward: (event: RendererEvent) => void;
}

const RENDERER_BRIDGE_KEY: InjectionKey<RendererBridgeProvider> = Symbol(
  'file-preview:renderer-bridge',
);

/** 由 `FilePreviewContent` 调用，向渲染器提供桥通道。 */
export function provideRendererBridge(provider: RendererBridgeProvider): void {
  provide(RENDERER_BRIDGE_KEY, provider);
}

/**
 * 渲染器侧使用：声明渲染器的桥接契约并拿到桥实例。
 * 必须在 `setup` 中调用；组件卸载时自动释放原生实例与 attach 清理函数。
 */
export function useRendererBridge<S>(
  spec: RendererBridgeSpec<S>,
): RendererBridge<S> {
  const provider = inject(RENDERER_BRIDGE_KEY, null);
  const bridge = provider ? provider.createBridge(spec) : createNoopRendererBridge(spec);
  onBeforeUnmount(() => {
    bridge.dispose();
  });
  return bridge;
}

/** 转发内层预览事件到外层 Hub（ZIP 嵌套使用）。 */
export function useRendererEventForwarder(): (event: RendererEvent) => void {
  const provider = inject(RENDERER_BRIDGE_KEY, null);
  return (event) => provider?.forward(event);
}
