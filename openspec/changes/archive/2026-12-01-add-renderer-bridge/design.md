## Context

### 现状事实（已核对代码）

| 事实 | 位置 |
|---|---|
| 内置渲染器不对外暴露任何实例/状态/事件 | `RendererHandle` 目前只有 `getToolbarGroups` / `onToolbarChange`（[base.types.ts](../../../packages/vue-file-preview/src/renderers/base.types.ts)） |
| Vue 侧内容区 `:key="currentFile?.url"`，换文件即重挂渲染器组件 | [FilePreviewContent.vue](../../../packages/vue-file-preview/src/FilePreviewContent.vue) |
| React / Angular 同类型文件复用组件，三端 remount 语义不一致 | [FilePreviewContent.tsx](../../../packages/react-file-preview/src/FilePreviewContent.tsx)、[renderer-outlet.ts](../../../packages/angular-file-preview/src/components/preview/renderer-outlet.ts) |
| 渲染器全部懒加载，组件 ref 在 chunk 落地后才可用 | [lazy.ts](../../../packages/vue-file-preview/src/renderers/lazy.ts) |
| Xlsx / Csv 在 resize 时重建控件，且**不销毁**旧实例 | [Xlsx/index.vue](../../../packages/vue-file-preview/src/renderers/Xlsx/index.vue)、[Csv/index.vue](../../../packages/vue-file-preview/src/renderers/Csv/index.vue) |
| x-data-spreadsheet 1.1.9 只派发 `cell-selected` / `cells-selected` / `cell-edited` / `change`，**无 sheet 切换事件**，也无活动 sheet 的公开 API | `node_modules/x-data-spreadsheet/src/index.js`、`src/component/bottombar.js` |
| 已有统一事件先例：自定义渲染器 `custom-event` + `ctx.emit` | [FilePreviewContent.vue](../../../packages/vue-file-preview/src/FilePreviewContent.vue) |
| ZIP 嵌套预览已存在，但只转发 `error` | [Zip/index.vue](../../../packages/vue-file-preview/src/renderers/Zip/index.vue) |
| 公共类型导出有契约测试强制三端对齐 | [public-api.test.mjs](../../../tests/contracts/public-api.test.mjs) |

### 问题本质

需求的多样性与事件的多样性不匹配：宿主需要的控制点横跨 20+ 个第三方库，如果由库逐一抽象成具名事件，公共 API 会随库的数量线性膨胀。正确做法是把**通道**做成公共契约，把**事件的产生**下沉到每个渲染器的一小段适配代码，并允许宿主自行追加。

## Goals / Non-Goals

**Goals**

- 宿主可订阅任意渲染器事件（名字由渲染器/宿主约定），库不维护事件目录。
- 订阅面跨文件切换、跨渲染器重建、跨异步 chunk 稳定存在。
- 提供状态快照、命令式控制、原生实例逃生舱三种递进的控制能力。
- 每渲染器接入成本固定为一小段 `attach`，新增渲染器不需要改公共 API。
- Xlsx / xls 的 sheet 能力完整落地（issue #13），并修复重建时的实例泄漏。
- 三端 API 同构。

**Non-Goals**

- 不枚举事件、不冻结事件名、不保证第三方透传事件的稳定语义。
- 不把原生实例作为推荐用法。
- 不改 resize 重建策略本身。
- 不做跨 Content 实例的全局事件总线。
- 本次不为 pdf / pptx / video / epub 编写默认 attach。

## Decisions

### 1. 订阅面放在 Content 级 Hub，而不是渲染器桥

**决策**：`FilePreviewContent` 在 `setup()` 同步创建 `RendererEventHub`，渲染器通过 bridge 接入 Hub，宿主只与 Hub 交互。渲染器桥（bridge）是 Hub 的插件，不直接对外暴露。

**理由**：
- Vue 侧换文件会重挂渲染器组件，桥会换新；若订阅挂在桥上，宿主的订阅在换文件后静默失效；
- 渲染器懒加载，ref 在 chunk 落地前为 `null`，宿主 `onMounted` 时绑定会丢事件；
- 三端 remount 语义不同（Vue 重挂、React/Angular 复用），只有 Content 层能给出统一生命周期。

**被否决方案**：把 `on/onAny` 放在渲染器桥（上一版草案）——换文件丢订阅、首屏窗口期丢事件。

### 2. 通用订阅，不维护事件目录

**决策**：`on(type: string, cb, opts?)` / `onAny(cb, opts?)`；事件名约定 `${rendererId}:${type}`（如 `xlsx:sheet-change`），`preview:` 为库保留前缀；库不校验名字、不冻结清单。

**理由**：一致性成本从"每个事件一份文档 + 兼容承诺"降为"每渲染器一段 attach"；宿主可自定义事件名，不必等发版。

**代价与缓解**：事件发现变难 → 提供 `onAny`（开发期打日志即可发现全部事件）；文档给"参考表"并标注 non-contractual；未加前缀的事件在 dev 下给一次警告。

### 3. `attach` 每代无条件执行，用 `hasSubscribers` 控制加工成本

**决策**：每次原生实例建立（首屏、resize 重建、重试）都调用一次 `attach(ctx)`，返回 cleanup；`attach` **不**按订阅情况决定是否执行。

**理由**：上一版草案的"无订阅不 attach"要求动态跟踪需求集合并处理"新订阅需要补挂监听"的死角，复杂度高、行为不确定。实际成本上，注册第三方监听很便宜，昂贵的是高频事件的载荷加工，因此把控制点放在 `ctx.hasSubscribers(type?)`。

**被否决方案**：需求驱动的懒 attach（`demand` 集合 + 动态挂载/卸载）。

### 4. 宿主 `attach` 钩子：追加而非覆盖，无 `suppressDefault`

**决策**：默认 attach 先执行，宿主 `rendererHooks[rendererId].attach` 后执行，共享同一 `emit`；不提供 `suppressDefault`。

**理由**：默认 attach 只补原生库确实缺失的事件（目前仅 `xlsx:sheet-change`），宿主的钩子用于**追加**自定义事件；若宿主需要完全接管，本就可通过 `customRenderers` 整体替换渲染器，不需要第二个开关。

**实现约束**：React 下钩子必须存放在 latest ref 中、只在原生代次变化时执行，否则内联箭头函数会触发 re-attach 风暴。

### 5. 状态与事件分离

**决策**：`getState()` 由 bridge 常驻维护（不依赖订阅）；事件只有在存在订阅者时才派发；Hub 为每个 `(renderer, type)` 缓存最后一次事件用于 `replay`（Map 上限 32，换文件清空）。

**理由**：状态是低频、廉价、必须可读的；事件是高频、可能昂贵、按需的。`replay` 解决"宿主订阅晚于首屏事件"的窗口期问题。

**被否决方案**：要求宿主在特定生命周期内订阅（把时序责任推给宿主）。

### 6. 代次模型：`generation` 由 Hub 单调分配

**决策**：每次原生实例重建，Hub 分配递增 `generation`（跨文件不清零）；事件携带 `generation`；桥卸载后其 `emit` 变为 no-op；`getNativeInstance()` 在同一 generation 内有效且与 `attach` 的 `ctx.native` 为同一对象。

**理由**：宿主需要区分"重建"与"换文件"，并丢弃迟到回调（Promise 解析晚于卸载）。Vue 的 keyed remount 让迟到回调成为必然。

### 7. 命令面用 `getController()` 类型收窄，原生实例仅作逃生舱

**决策**：`getController<T>()` 返回带 `kind` 判别字段的控制器（本次只有 `XlsxController`）；`getNativeInstance<T>()` 开放但文档标注"重建即失效、无兼容保证"。

**理由**：控制器是可控的最小接口（不会把 exceljs 的类型拖进公共 d.ts），原生实例兜住极端场景。

**被否决方案**：直接把原生实例作为主 API（类型耦合 + 重建失效 + 无契约）。

### 8. 受控参数用 `rendererProps`，不为每个能力加组件 prop

**决策**：`rendererProps?: Partial<Record<RendererId, object>>`，由注册表合并进渲染器 props；本次 `xlsx` 支持 `{ activeSheetName?: string; activeSheetIndex?: number }`。

**理由**：避免每加一个渲染器能力就在 Content/Embed/Modal 三处各加一个 prop（issue #13 的 `activeSheetName` 是第一个，但不会是最后一个）。

**优先级规则**：`activeSheetName` 优先于 `activeSheetIndex`；名字不存在时忽略该次切换（不回退到 index、不报错）。

### 9. `source` 定稿为 `init | user | api | native`

- `init`：首屏或重建后恢复的初始状态；
- `user`：控件内部用户操作；
- `api`：宿主通过受控 props 或命令触发的切换；
- `native`：从第三方库原样透传、无法判定来源的事件。

### 10. Hub 入口挂在组件实例上

**决策**：`FilePreviewContent` / `FilePreviewEmbed` / `FilePreviewModal` 实例直接暴露 `on` / `onAny` / `getState` / `getNativeInstance` / `onNativeInstanceChange` / `getController` / `getRendererId`；同时提供组件事件 `renderer-event` 供模板内使用。

**理由**：模板与 ref 两种用法都不需要知道 Hub/bridge 的存在；`@renderer-event` 也是 ZIP 嵌套透传的传输方式。

### 11. 三端同步，Vue 先行

**决策**：core 协议一次到位，Vue 先行验证，React / Angular 在同一 change 内跟进（同一协议、薄适配）。

**理由**：`tests/contracts/public-api.test.mjs` 已强制三端公共类型对齐；仓库既有"新增能力三端同步"约定（见 `support-type` skill）。若拆成 Vue-only，三端会长期分叉。

**代价**：Xlsx 适配要写三份（三端渲染器本就是三份独立实现）。

### 12. 事件载荷只放纯数据

**决策**：`payload` 禁止携带原生实例/DOM 节点；`file` / `index` / `path` 由 Hub 补齐；ZIP 嵌套事件带 `path: string[]`。

**理由**：宿主可能长期持有 payload，若含原生对象会阻止 GC，并在重建后拿到失效引用。

### 13. 不引入第三方事件库

**决策**：Hub / bridge 用 `Set` + `Map` 自实现（约 80 行），不新增依赖。

**理由**：包体与 `ALWAYS_INLINE` 策略不变；订阅、replay、代次、错误隔离都需要自有语义，`mitt` 之类覆盖不到。

## 接口草案

```ts
// core: renderer-bridge/types.ts
export type RendererId =
  | 'xlsx' | 'csv' | 'pdf' | 'docx' | 'doc' | 'pptx' | 'ppt'
  | 'video' | 'audio' | 'epub' | 'mobi' | 'msg' | 'zip' | 'image'
  | 'font' | 'cad' | 'markdown' | 'text' | 'json' | 'xml' | 'subtitle';

export type RendererEventSource = 'init' | 'user' | 'api' | 'native';

export interface RendererEvent<P = unknown> {
  renderer: RendererId;
  type: string;
  source: RendererEventSource;
  generation: number;
  file: PreviewFile;
  index: number;
  /** ZIP 嵌套路径；顶层为 undefined */
  path?: string[];
  payload?: P;
}

export interface SubscribeOptions {
  /** 补发该 (renderer, type) 最近一次事件 */
  replay?: boolean;
  /** 每订阅者节流（毫秒） */
  throttle?: number;
}

export interface AttachContext<S = unknown> {
  renderer: RendererId;
  generation: number;
  native: unknown | null;
  container: HTMLElement | null;
  state: Readonly<S>;
  file: PreviewFile;
  /** 重建/卸载即 abort，替代大部分 cleanup 样板 */
  signal: AbortSignal;
  emit: (type: string, payload?: unknown, source?: RendererEventSource) => void;
  /** 高频事件的载荷加工前先问一句，避免无人订阅时白算 */
  hasSubscribers: (type?: string) => boolean;
}

/** 渲染器实现此契约；core 提供 helper 处理代次/清理/异常隔离 */
export interface RendererBridgeSpec<S = unknown> {
  id: RendererId;
  getState(): S;
  attach(ctx: AttachContext<S>): void | (() => void);
  destroyNative?(native: unknown): void;
}

export interface RendererController {
  readonly kind: string;
}

export interface XlsxController extends RendererController {
  readonly kind: 'xlsx';
  setActiveSheet(sheetName: string): void;
  setActiveSheetIndex(index: number): void;
  getSheetState(): { sheets: string[]; sheetName: string; sheetIndex: number };
}

/** 组件实例暴露的 accessor（三端同构） */
export interface PreviewRendererAccessor {
  on(type: string, cb: (e: RendererEvent) => void, opts?: SubscribeOptions): () => void;
  onAny(cb: (e: RendererEvent) => void, opts?: SubscribeOptions): () => void;
  getRendererId(): RendererId | null;
  getState<T = unknown>(): Readonly<T> | null;
  getNativeInstance<T = unknown>(): T | null;
  onNativeInstanceChange(
    cb: (info: { renderer: RendererId; generation: number }) => void,
  ): () => void;
  getController<T extends RendererController = RendererController>(): T | null;
}

/** 宿主追加的事件挂载（按渲染器声明，避免整棵组件树重算） */
export type RendererHooks = Partial<
  Record<RendererId, { attach: (ctx: AttachContext) => void | (() => void) }>
>;
```

## 生命周期时序

**首屏**
`Content setup → Hub 创建 → 渲染器 chunk → bridge 创建 → native 创建 → 意图恢复（rendererProps）→ attach（默认 + 宿主）→ rendered 事件 → 初始事件（source: 'init'）`

- `init` 必须在 `rendered` 之后派发；晚订阅者靠 `replay: true` 补发。
- `rendered` 不得等待 attach 完成，attach 异常不得阻断首屏回调。

**resize 重建**
`attach cleanup（signal abort）→ destroyNative → 新 native → 意图重放 → attach → 事件（source: 'init'）`

- 重放发生在 attach 之前，保证宿主看到的第一个状态是恢复后的状态。

**换文件**
`Hub 保留订阅、清空 replay 缓存 → 旧 bridge 卸载（emit 失效）→ 新 bridge 接入 → 新文件初始状态`

**ZIP 嵌套**
内层 Content 有独立 Hub；Zip 渲染器订阅内层 `onAny`，以外层 bridge 的名义转发并补 `path`，避免宿主把内层文件的事件当成外层。

**卸载**
`Hub 销毁 → 所有 bridge 卸载（attach cleanup + destroyNative）→ 订阅集合清空`

## Risks / Trade-offs

| 风险 | 缓解 |
|---|---|
| 事件名无契约，语义漂移 | 前缀约定 + 文档"参考表"标 non-contractual + `onAny` 可发现；透传事件不承诺稳定 |
| 订阅者抛错影响派发 | 逐订阅者 `try/catch`，异常仅 `console.error`，其余订阅者与渲染不受影响 |
| attach 抛错影响首屏 | attach 包裹 `try/catch`，失败仅禁用该代事件，不影响加载与 `rendered` |
| React 内联钩子导致 re-attach 风暴 | 钩子存 latest ref，只在原生代次变化时执行 |
| xlsx 内部字段耦合（`bottombar.swapFunc`） | 收敛到单一适配层并注释；控件版本由 `ALWAYS_INLINE` 固定为 1.1.9 |
| 高频事件压垮宿主 | 默认不节流（透明），`SubscribeOptions.throttle` 可按订阅者开启；渲染器用 `hasSubscribers` 跳过昂贵载荷构造 |
| Vue 重挂渲染器导致旧实例迟到回调 | bridge 卸载后 `emit` no-op + Hub 代次校验 |
| 公共 API 面膨胀 | 只暴露 7 个 accessor 方法；控制器按渲染器实现，不集中到 Content |
| React 改为 `forwardRef` 后组件类型形状变化（`ForwardRefExoticComponent`），宿主若把组件赋给 `ComponentType<Props>` 等旧类型可能不兼容 | 在 README / 迁移说明中注明；`ComponentProps<typeof FilePreviewEmbed>` 用法不受影响；如需严格兼容可保留一个内层组件、外层再包 `forwardRef` |
| 三端实现漂移 | 协议在 core，三端只做薄适配；contracts 测试强制类型导出对齐 |
| Xlsx 行为变更（保持 sheet、销毁实例） | 在 CHANGELOG 与文档标注为修复；无订阅、无 `rendererProps` 时其余行为不变 |

## Migration

issue #13 的旧用法映射：

| 旧方案（`@vue-office/excel`） | 本方案 |
|---|---|
| `:activeSheet-name="name"` | `:renderer-props="{ xlsx: { activeSheetName: name } }"` |
| `@sheet-change="onSheetChange"` | `@renderer-event="onEvent"`（过滤 `e.type === 'xlsx:sheet-change'`）或 `preview.on('xlsx:sheet-change', onSheetChange)` |
| `ref.setActiveSheet(name)` | `preview.getController<XlsxController>()?.setActiveSheet(name)` |
| `ref.getSheetState()` | `preview.getState<XlsxState>()`（或控制器的 `getSheetState()`） |
