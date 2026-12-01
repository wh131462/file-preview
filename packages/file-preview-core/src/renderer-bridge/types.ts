import type { PreviewFile } from '../types';

/**
 * 渲染器标识。
 * 与文件类型解耦：`xlsx` / `xls` 同属 `xlsx` 渲染器，宿主订阅一次即可覆盖两者。
 */
export type RendererId =
  | 'xlsx'
  | 'csv'
  | 'pdf'
  | 'docx'
  | 'doc'
  | 'pptx'
  | 'ppt'
  | 'video'
  | 'audio'
  | 'epub'
  | 'mobi'
  | 'msg'
  | 'zip'
  | 'image'
  | 'font'
  | 'cad'
  | 'markdown'
  | 'text'
  | 'json'
  | 'xml'
  | 'subtitle';

/**
 * 事件来源。
 * - init：首屏或重建后恢复的初始状态
 * - user：控件内部的用户操作
 * - api：宿主通过受控参数或命令触发的切换
 * - native：从第三方库原样透传、无法判定来源
 */
export type RendererEventSource = 'init' | 'user' | 'api' | 'native';

/**
 * 渲染器事件信封（框架无关）。
 * `payload` 只允许放纯数据，禁止携带原生实例或 DOM 节点。
 */
export interface RendererEvent<P = unknown> {
  /** 所属渲染器 */
  renderer: RendererId;
  /** 事件名，约定 `${renderer}:${name}` */
  type: string;
  /** 事件来源 */
  source: RendererEventSource;
  /** 原生实例代次，重建后递增 */
  generation: number;
  /** 事件所属文件 */
  file: PreviewFile;
  /** 文件在 files 中的索引 */
  index: number;
  /** ZIP 嵌套路径；顶层事件为 undefined */
  path?: string[];
  /** 事件载荷（纯数据） */
  payload?: P;
}

/** 原生实例代次变化通知。 */
export interface NativeInstanceChange {
  renderer: RendererId;
  generation: number;
}

/** 订阅选项。 */
export interface SubscribeOptions {
  /** 补发该 (renderer, type) 最近一次事件 */
  replay?: boolean;
  /** 按订阅者独立节流（毫秒） */
  throttle?: number;
}

/**
 * 渲染器 attach 上下文。
 * 每次原生实例建立（首屏、重建、重试）调用一次，`signal` 在重建/卸载时 abort。
 */
export interface AttachContext<S = unknown> {
  renderer: RendererId;
  generation: number;
  /** 原生实例；纯 DOM 渲染的渲染器为 null */
  native: unknown | null;
  /** 渲染容器；无容器的渲染器为 null */
  container: HTMLElement | null;
  /** 当前状态快照 */
  state: Readonly<S>;
  /** 当前文件 */
  file: PreviewFile | null;
  /** 重建/卸载即 abort */
  signal: AbortSignal;
  /** 派发事件（仅在存在订阅者或需要回放时有实际开销） */
  emit: (type: string, payload?: unknown, source?: RendererEventSource) => void;
  /** 高频载荷加工前先判断是否有人关心 */
  hasSubscribers: (type?: string) => boolean;
}

/** 渲染器实现的桥接契约。 */
export interface RendererBridgeSpec<S = unknown> {
  id: RendererId;
  /** 当前状态快照（常驻维护，不依赖订阅） */
  getState: () => S;
  /** 每代原生实例调用一次；返回 cleanup */
  attach: (ctx: AttachContext<S>) => void | (() => void);
  /**
   * 销毁旧代原生实例。
   * 只应释放传入实例自身的资源（DOM 子树 / 监听 / 上下文），**不要清空共享容器**：
   * 重建时新实例可能已经挂载进同一容器，误清会直接把新内容抹掉。
   * 建议在重建前先调用 `bridge.releaseNative()`，再创建新实例。
   */
  destroyNative?: (native: unknown) => void;
  /** 命令式控制器（可选） */
  getController?: () => RendererController | null;
}

/** 宿主追加的 attach 钩子。 */
export type RendererAttachHook = (ctx: AttachContext) => void | (() => void);

/** 宿主按渲染器声明的挂载钩子集合。 */
export type RendererHooks = Partial<Record<RendererId, { attach: RendererAttachHook }>>;

/**
 * 宿主传给渲染器的受控参数（按渲染器 id）。
 * 例：`{ xlsx: { activeSheetName: 'Sheet2' }, pdf: { initialPage: 3 } }`。
 */
export type RendererProps = Partial<Record<RendererId, Record<string, unknown>>>;

/** 控制器基类：用 `kind` 做类型收窄。 */
export interface RendererController {
  readonly kind: string;
}

/** 电子表格状态快照。 */
export interface XlsxSheetState {
  /** 工作表列表（按工作簿顺序） */
  sheets: string[];
  /** 当前 sheet 名 */
  sheetName: string;
  /** 当前 sheet 下标，与 sheets 对应 */
  sheetIndex: number;
}

/** 电子表格命令式控制器。 */
export interface XlsxController extends RendererController {
  readonly kind: 'xlsx';
  /** 激活指定 sheet；目标与当前相同时也会强制激活 */
  setActiveSheet: (sheetName: string) => void;
  /** 按索引激活 sheet；越界忽略 */
  setActiveSheetIndex: (index: number) => void;
  /** 读取当前 sheet 状态 */
  getSheetState: () => XlsxSheetState;
}

/**
 * 组件实例暴露的渲染器访问接口（Vue / React / Angular 三端同构）。
 * 未匹配到渲染器或渲染器未接入时，查询类方法返回 null，订阅类方法保持可用。
 */
export interface PreviewRendererAccessor {
  /** 订阅指定事件（按函数身份去重，取消订阅幂等） */
  on: <P = unknown>(
    type: string,
    callback: (event: RendererEvent<P>) => void,
    options?: SubscribeOptions,
  ) => () => void;
  /** 订阅全部事件 */
  onAny: <P = unknown>(
    callback: (event: RendererEvent<P>) => void,
    options?: SubscribeOptions,
  ) => () => void;
  /** 当前渲染器标识 */
  getRendererId: () => RendererId | null;
  /** 当前渲染器状态快照 */
  getState: <T = unknown>() => Readonly<T> | null;
  /** 当前代次的原生实例（重建即失效，无兼容保证） */
  getNativeInstance: <T = unknown>() => T | null;
  /** 原生实例代次变化通知 */
  onNativeInstanceChange: (
    callback: (change: NativeInstanceChange) => void,
  ) => () => void;
  /** 命令式控制器（按 kind 收窄） */
  getController: <T extends RendererController = RendererController>() => T | null;
}
