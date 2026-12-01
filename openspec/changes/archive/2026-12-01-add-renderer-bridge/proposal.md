## Why

库内每个内置渲染器都包裹一个第三方库（pdf.js、x-data-spreadsheet、pptx-preview、video.js、epub-ts、three、JSZip…），这些库都有自己的状态与事件，但当前全部锁死在渲染器组件内部：

- 内置渲染器不对外暴露状态、事件或命令，宿主想补一个事件只能整体替换渲染器（`customRenderers` 只能替换、不能包裹）；
- issue [#13](https://github.com/wh131462/file-preview/issues/13)（多 sheet 标注场景）是最典型的诉求：当前 sheet、切换通知、主动切 sheet 一个都拿不到；
- 渲染器会因 resize / 换文件重建（Vue 侧内容区 `:key="currentFile?.url"` 直接重挂渲染器组件），任何"直挂第三方实例"的写法都会在重建后静默失效；
- 如果为每个渲染器逐一设计事件（`sheet-change`、`page-change`、`time-update`…），公共 API 会迅速膨胀，每个事件都变成长期兼容负担。

需要一次性建立**架构级出口**：宿主自行订阅任意渲染器事件、读取状态、命令式控制、必要时拿到原生实例；库不维护事件目录，只提供稳定的订阅通道与每渲染器一份极薄的 `attach` 适配。

## What Changes

- **core 新增 `renderer-bridge` 协议**：`RendererEvent` 信封、`AttachContext`、`RendererBridgeSpec`、`RendererId`、`SubscribeOptions`，以及框架无关的 `createRendererEventHub()`（订阅、replay、代次、错误隔离）。
- **三端组件实例暴露统一 accessor**（`on` / `onAny` / `getState` / `getNativeInstance` / `onNativeInstanceChange` / `getController`），`FilePreviewContent` / `FilePreviewEmbed` / `FilePreviewModal` 都可用。
- **新增 `rendererProps` 受控参数通道**：按 `RendererId` 传入渲染器初始化/受控参数，避免每加一个能力就给组件加一个 prop。
- **渲染器侧 `attach` 机制**：每代原生实例调用一次，返回 cleanup；默认 attach 只补"原生库确实没有事件"的洞，宿主可用 `rendererHooks` 追加自己的挂载逻辑。
- **Xlsx 首个接入**：`xlsx:sheet-change` 事件、`rendererProps.xlsx.activeSheetName/activeSheetIndex` 受控切换、`getController().setActiveSheet()`、resize 重建后保持当前 sheet、补充原生实例销毁（一次性覆盖 `xlsx` / `xls`）。CSV 复用同一适配层，但因单 sheet 不暴露控制器。
- **ZIP 嵌套透传**：内层预览的事件带 `path` 转发到外层 Hub，宿主可区分内层文件。
- **自定义渲染器接入同一通道**：`CustomRendererContext` 增加 bridge 注册能力，保留既有 `ctx.emit` / `custom-event` 行为不变。
- **类型、契约测试与文档**：core 与三端公共类型导出、`tests/contracts` 追加、文档与示例页。

## Capabilities

### New Capabilities

- `renderer-bridge`: 渲染器事件/状态/命令/原生实例的统一出口协议与 Hub 运行时。
- `xlsx-sheet-navigation`: 电子表格渲染器的 sheet 状态读取、切换事件、受控与命令式切换（覆盖 `xlsx` / `xls`），即 issue #13 的验收范围。

### Modified Capabilities

<!-- 本次不改动既有 capability 的 spec 级契约；custom-renderer 仅新增可选接入点，向后兼容 -->

## Impact

**core**
- 新增 `packages/file-preview-core/src/renderer-bridge/`（types、hub、bridge helper）
- `packages/file-preview-core/src/index.ts` 导出

**三端框架包（Vue / React / Angular）**
- 组件实例 accessor：Vue `defineExpose`、React 新增 `forwardRef + useImperativeHandle`、Angular 公开方法
- `FilePreviewContent` / `FilePreviewEmbed` / `FilePreviewModal`：`rendererProps`、`rendererHooks` props，组件事件 `renderer-event`
- 渲染器注册表 `RendererContext` 扩展（`rendererHooks` / `rendererProps` / event hub）
- `renderers/Xlsx`：sheet 状态、attach 适配、受控与命令、重建保持、销毁；`renderers/Csv` 复用适配层
- `renderers/Zip`：嵌套事件透传
- `types.ts` / `index.ts` 公共类型导出；React 组件签名变化（新增 `forwardRef`）

**行为变更（非纯增量，需在 CHANGELOG 标注）**
- resize 重建后**保持当前 sheet**（现状是回退到第一个）
- 重建/卸载时**销毁旧原生实例**（现状 `Xlsx` / `Csv` 只清空容器，存在实例与监听泄漏）
- 事件默认只在有订阅者时派发；未订阅时除上述两项修复外，渲染结果与当前一致

**测试**
- `tests/unit/renderer-bridge.test.mjs`：Hub 订阅、replay、代次、错误隔离、卸载后不再派发
- `tests/unit/parsers.test.mjs` 或新增文件：sheet 名列表与索引解析纯函数
- `tests/contracts/public-api.test.mjs`：新增公共类型导出

## Non-Goals

- 不枚举事件目录、不冻结事件名（仅约定 `${rendererId}:${type}` 前缀；`preview:` 为库保留前缀）
- 本次不接入 `pdf` / `pptx` / `video` / `epub` 等其余渲染器的默认 attach（协议就绪后按需追加）
- 不改变 resize 重建策略本身（长期应评估"只 resize view"，属独立议题）
- 不做全局单例 Hub，不跨 Content 实例共享订阅
- 不把原生实例作为推荐用法（`getNativeInstance()` 为逃生舱，无兼容保证）
