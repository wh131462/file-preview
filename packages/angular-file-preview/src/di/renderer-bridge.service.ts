import { Injectable, NgZone, inject, isDevMode } from '@angular/core';
import {
  createRendererBridge,
  createRendererEventHub,
  type NativeInstanceChange,
  type PreviewFile,
  type PreviewRendererAccessor,
  type RendererBridge,
  type RendererBridgeSpec,
  type RendererController,
  type RendererEvent,
  type RendererHooks,
  type SubscribeOptions,
} from '../fp-core';

/** 由 `FilePreviewContent` 注入的宿主上下文。 */
export interface RendererBridgeHostContext {
  getFile: () => PreviewFile | null;
  getHooks: () => RendererHooks | undefined;
}

/**
 * 渲染器事件桥服务：每个 `FilePreviewContent` 一份（组件级 provider）。
 * - 渲染器通过 `createBridge` 接入并派发事件；
 * - 宿主通过 Content / Embed / Modal 的公开方法订阅；
 * - 派发统一进入 NgZone，保证宿主回调内的 signal 更新能触发变更检测。
 */
@Injectable()
export class RendererBridgeService implements PreviewRendererAccessor {
  private readonly zone = inject(NgZone);
  private readonly hub = createRendererEventHub({ dev: isDevMode() });
  private host: RendererBridgeHostContext = {
    getFile: () => null,
    getHooks: () => undefined,
  };

  /** 由 Content 在构造期调用；读取时始终取最新值。 */
  configure(host: RendererBridgeHostContext): void {
    this.host = host;
  }

  /** 文件/索引变化时刷新 Hub 上下文。 */
  configureContext(file: PreviewFile | null, index: number): void {
    this.hub.configure({ file, index });
  }

  /** 渲染器侧接入；返回的桥负责代次、attach 与销毁。 */
  createBridge<S>(spec: RendererBridgeSpec<S>): RendererBridge<S> {
    const bridge = createRendererBridge(spec, {
      sink: {
        dispatch: (event) => {
          this.zone.run(() => this.hub.dispatch(event));
        },
        hasSubscribers: (renderer, type) => this.hub.hasSubscribers(renderer, type),
      },
      getFile: () => this.host.getFile(),
      getHostAttach: () => this.host.getHooks()?.[spec.id]?.attach,
      allocateGeneration: () => this.hub.allocateGeneration(),
    });
    this.hub.connect(bridge as RendererBridge<unknown>);
    return bridge;
  }

  /** ZIP 嵌套等场景：把内层事件转发到当前 Hub。 */
  forward(event: RendererEvent): void {
    this.zone.run(() => this.hub.forward(event));
  }

  on = <P = unknown>(
    type: string,
    callback: (event: RendererEvent<P>) => void,
    options?: SubscribeOptions,
  ): (() => void) => this.hub.on(type, callback, options);

  onAny = <P = unknown>(
    callback: (event: RendererEvent<P>) => void,
    options?: SubscribeOptions,
  ): (() => void) => this.hub.onAny(callback, options);

  getRendererId = () => this.hub.getBridge()?.renderer ?? null;

  getState = <T = unknown>(): Readonly<T> | null => this.hub.getState<T>();

  getNativeInstance = <T = unknown>(): T | null => this.hub.getNativeInstance<T>();

  onNativeInstanceChange = (
    callback: (change: NativeInstanceChange) => void,
  ): (() => void) => this.hub.onNativeInstanceChange(callback);

  getController = <T extends RendererController = RendererController>(): T | null =>
    this.hub.getController() as T | null;

  /** Content 销毁时释放 Hub 与当前桥。 */
  dispose(): void {
    this.hub.dispose();
  }
}
