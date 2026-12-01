## 1. core：协议类型与 Hub 运行时

- [x] 1.1 新增 `packages/file-preview-core/src/renderer-bridge/types.ts`：`RendererId`、`RendererEvent`、`RendererEventSource`、`SubscribeOptions`、`AttachContext`、`RendererBridgeSpec`、`RendererController`、`PreviewRendererAccessor`、`RendererHooks`
- [x] 1.2 新增 `packages/file-preview-core/src/renderer-bridge/hub.ts`：`createRendererEventHub()`，实现 `on` / `onAny` / `connect` / `disconnect` / `dispatch` / `getState` / `getNativeInstance` / `onNativeInstanceChange` / `configure({ file, index, urls })`
- [x] 1.3 Hub 实现：订阅按函数身份去重、unsubscribe 幂等、逐订阅者 `try/catch` 隔离、`(renderer, type)` 最近事件缓存（上限 32，换文件清空）、`generation` 单调分配、桥卸载后 `emit` 为 no-op
- [x] 1.4 新增 `packages/file-preview-core/src/renderer-bridge/bridge.ts`：`createRendererBridge(spec)` helper，负责代次推进、`attach` 调用与 cleanup、`signal` abort、`destroyNative`、`hasSubscribers` 注入、attach 异常降级
- [x] 1.5 事件名约定校验：非 `${rendererId}:` 前缀在 dev 下告警一次（`import.meta.env.DEV` / `process.env.NODE_ENV` 由框架层注入，core 提供开关）
- [x] 1.6 `packages/file-preview-core/src/index.ts` 导出全部公共类型与 `createRendererEventHub` / `createRendererBridge`
- [x] 1.7 保持 core 不 import 任何第三方类型；无新增运行时依赖

## 2. 电子表格纯函数（core）

- [x] 2.1 新增 `getSheetNames(sheets: readonly XSheetData[]): string[]`
- [x] 2.2 新增 `resolveSheetIndex(sheets, { name?, index? }): number | -1`：`name` 优先、找不到返回 `-1`、越界返回 `-1`
- [x] 2.3 新增 `buildSheetState(sheets, index)` 返回 `{ sheets, sheetName, sheetIndex }`
- [x] 2.4 为上述函数补单元测试（`tests/unit/`）

## 3. Vue 接线

- [x] 3.1 `composables/useRendererBridge.ts`：`useRendererBridge(spec)` 返回 `{ setNative, releaseNative, emit }`，内部 `inject` 渲染器桥通道，缺省时返回 no-op（保证渲染器可无条件调用）
- [x] 3.2 `FilePreviewContent.vue`：`setup()` 同步创建 Hub 并 `provide`；接入 `rendererProps` / `rendererHooks` props；订阅 `renderer-event` 组件事件转发
- [x] 3.3 `FilePreviewContent.vue`：渲染器 ref 变更时 `connect` / `disconnect` 桥（切换文件、卸载、渲染器未加载）
- [x] 3.4 `FilePreviewContent.vue`：`defineExpose` 暴露 `on` / `onAny` / `getRendererId` / `getState` / `getNativeInstance` / `onNativeInstanceChange` / `getController`
- [x] 3.5 `FilePreviewEmbed.vue` / `FilePreviewModal.vue`：透传 `rendererProps` / `rendererHooks`、透传 `@renderer-event`、`defineExpose` 转发上述 accessor
- [x] 3.6 `renderers/registry.ts`：`RendererContext` 增加 `rendererHooks` / `rendererProps`，`getProps` 允许合并受控参数

## 4. React 接线

- [x] 4.1 新增 `useRendererBridge(spec)` hook（`renderers/useRendererBridge.ts`），提供 bridge 接入与 no-op 回退
- [x] 4.2 `FilePreviewContent.tsx`：Hub 创建（`useRef` 惰性初始化）与 Provider；`rendererProps` / `rendererHooks` props；`onRendererEvent` 回调 prop
- [x] 4.3 `FilePreviewContent.tsx`：renderer ref 回调中 `connect` / `disconnect`
- [x] 4.4 `FilePreviewEmbed.tsx` / `FilePreviewModal.tsx`：改为 `forwardRef` + `useImperativeHandle`，暴露 accessor；保持 props 与现有行为不变
- [x] 4.5 `renderers/registry.ts`：同 Vue，扩展 `RendererContext` 与 `getProps`
- [x] 4.6 宿主钩子使用 latest ref（`useRef` + `useEffect` 更新），确保内联箭头函数不会触发 re-attach

## 5. Angular 接线

- [x] 5.1 新增 `di/renderer-bridge.service.ts`（或复用 `PreviewEventsService` 模式）承载 Hub 并对外暴露 accessor
- [x] 5.2 `file-preview-content.ts`：创建 Hub，`rendererProps` / `rendererHooks` inputs，`rendererEvent` output
- [x] 5.3 `renderer-outlet.ts`：`onRendererHandle` 同时接收 bridge，负责 connect / disconnect
- [x] 5.4 `file-preview-content.ts` / `file-preview-embed.ts` / `file-preview-modal.ts`：公开 accessor 方法，供 `@ViewChild` 使用
- [x] 5.5 Hub 派发包 `NgZone.run`，保证宿主回调内更新 signal 能触发变更检测
- [x] 5.6 `renderers/registry.ts`：扩展 `getProps` 上下文

## 6. Vue：Xlsx 接入

- [x] 6.1 `renderers/Xlsx/index.vue`：保存当前 `Spreadsheet` 实例与容器引用，替换现有局部 `const s`
- [x] 6.2 先解析数据再建桥：`sheets` / `sheetName` / `sheetIndex` 由纯函数从 `XSheetData[]` 得出，不依赖控件内部
- [x] 6.3 实现 `attach`：包装 `bottombar.swapFunc` 捕获用户切换（保存原函数、cleanup 还原、防重复包裹）；`emit('xlsx:sheet-change', payload, source)`
- [x] 6.4 实现 `setActiveSheet` / `setActiveSheetIndex`：通过 `bottombar.clickSwap2(items[i])` 同步高亮，标记得知来源为 `api`
- [x] 6.5 受控：watch `activeSheetName` / `activeSheetIndex`（`name` 优先，同值忽略，`-1` 忽略），并在每次 attach 后重放
- [x] 6.6 resize 重建：重建前读取当前 sheet，`loadData` 后恢复；换文件时重置
- [x] 6.7 生命周期：`onBeforeUnmount` / 重建前 `destroyNative`（清空容器 + 解除包装 + abort signal）
- [x] 6.8 实现 `destroyNative` 与 `signal` 联动，避免重复清理
- [x] 6.9 首屏：`reporter.ready()` 之后派发一次 `source: 'init'` 事件
- [x] 6.10 相同状态去重（同一代次内 `(sheetName, sheetIndex)` 未变化不派发），命令式同值强制激活除外
- [x] 6.11 暴露 `XlsxController`（`kind: 'xlsx'`）供 `getController` 返回
- [x] 6.12 `renderers/Csv/index.vue`：复用实例保存与销毁逻辑（单 sheet，不提供控制器、不派发 sheet 事件）

## 7. React：Xlsx 接入

- [x] 7.1 对齐 Vue 的 6.1–6.11（React 已有 `spreadsheetRef`，重点在 attach / 受控 / 重建恢复 / 销毁）
- [x] 7.2 `renderers/Csv`：复用实例保存与销毁逻辑

## 8. Angular：Xlsx 接入

- [x] 8.1 对齐 Vue 的 6.1–6.11（类组件，attach 在实例创建处）
- [x] 8.2 `renderers/Csv`：复用实例保存与销毁逻辑

## 9. ZIP 嵌套事件透传

- [x] 9.1 三端 `renderers/Zip`：订阅内层 `FilePreviewContent` 的 `onAny`，以外层 bridge 名义转发并补 `path`
- [x] 9.2 内层未选文件 / 未渲染时 MUST NOT 转发
- [x] 9.3 外层 `getNativeInstance()` MUST 仍指外层渲染器（或 zip 自身）实例

## 10. 自定义渲染器接入

- [x] 10.1 `CustomRendererContext` 增加 `registerBridge(spec)`（三端同构），保留 `emit` / `custom-event` 行为不变
- [x] 10.2 自定义渲染器调用 `registerBridge` 后，`on` / `getState` / `getNativeInstance` / `getController` 对其生效
- [x] 10.3 未注册时全部 accessor 安全返回 `null` / no-op

## 11. 测试与契约

- [x] 11.1 `tests/unit/renderer-bridge.test.mjs`：订阅/取消、函数去重、replay、换文件清缓存、generation 递增、桥卸载后 emit no-op、订阅者异常隔离、attach 异常降级
- [x] 11.2 电子表格纯函数测试（sheet 列表、索引解析、越界/重名兜底）
- [x] 11.3 `tests/contracts/public-api.test.mjs`：新增公共类型导出（`RendererEvent`、`PreviewRendererAccessor`、`RendererId`、`AttachContext`、`RendererHooks`、`RendererController`、`XlsxController`）
- [x] 11.4 运行 `pnpm lint`、`pnpm --filter @eternalheart/file-preview-core build`、`pnpm test`
- [x] 11.5 三端构建：`pnpm build:lib`，确认无类型错误、包体无新增依赖

## 12. 文档与示例

- [x] 12.1 `packages/docs/api/components.md`：新增"渲染器事件与访问接口"章节（`on` / `onAny` / `getState` / `getNativeInstance` / `getController` / `rendererProps` / `rendererHooks` / `@renderer-event`）
- [x] 12.2 新增 `packages/docs/guide/renderer-events.md`：事件命名约定、`source` 语义、replay、节流、ZIP `path`、参考事件表（标注 non-contractual）
- [x] 12.3 Vue / Angular README 与 `README.zh-CN.md`：三端写法对照
- [x] 12.4 迁移说明：issue #13 旧 API 映射（`activeSheetName` → `rendererProps.xlsx.activeSheetName`、`sheet-change` → `on('xlsx:sheet-change')`、`setActiveSheet` → `getController()`）
- [x] 12.5 仓库无 CHANGELOG，行为修复已写入 `packages/docs/guide/renderer-events.md` 的「行为说明」与 proposal 的「行为变更」

## 13. 示例与人工验收

- [x] 13.1 Vue example：多 sheet xlsx + 事件日志面板（`@renderer-event`）+ 按钮触发 `setActiveSheet`
- [x] 13.2 React / Angular example：同样场景各一份（`packages/example`、`packages/angular-example`）
- [x] 13.3 人工验收清单见文末（仓库无 PR 流程，直接写入本文件）
- [x] 13.4 检查连续 resize 后 DOM 中仅存在一个表格容器、tab 数量与当前 sheet 稳定：已用无头 Chrome 实测 React（containerChildren=1、canvases=1、generation 递增、sheet 保持 Sheet2 与 Vue（canvas=1、tabs=4、activeTab=Sheet2）；订阅数量未单独计数，但每次重建都会先 releaseNative 再 setNative，实例不累积

## 实现备注（2026-12-01）

- 受控参数合并在各端 `FilePreviewContent` 的 `builtinInputs`/`builtinRendererProps` 内完成，未扩展 `RendererContext`（3.6 / 4.5 / 5.6）：注册表保持原样，宿主 `rendererProps` 按 `getRendererId(fileType)` 合并，`xls` 与 `xlsx` 共用同一渲染器 id。
- Angular 未改造 `RendererOutlet` 传递句柄（5.3）：改为 `FilePreviewContent` 组件级 provider 提供 `RendererBridgeService`，动态渲染器通过 DI 直接接入，派发经 `NgZone.run`。
- 外层 Zip 尚未注册自己的渲染器桥（9.3）：内层事件通过 `hub.forward` 透传（带 `path`），但 `getNativeInstance()` 在 ZIP 场景返回 `null`；如需外层原生实例需后续给 Zip 注册空桥。
- 组件事件 `renderer-event` 仅在宿主实际绑定监听时订阅（Vue 通过 vnode props、React 通过 prop、Angular 通过 output），未绑定时不产生派发。
- 外层 Zip 已注册自己的桥（`id: 'zip'`，状态为 `{ files, dirs, size, selectedPath }`）：`getRendererId()` 返回 `zip`、`getState()` 可读；ZIP 控件无原生实例，`getNativeInstance()` 仍为 `null`（9.3 按此语义完成）。
- 修复 React StrictMode 下事件全部丢失：Content 的 `useEffect` 清理会在 StrictMode 的模拟卸载中执行，原实现直接 `hub.dispose()` 导致 Hub 永久失效（事件被丢弃，但 `getState` 仍可读，表现为"能读到状态但收不到事件"）。改为按挂载计数延后一拍释放，真实卸载才 dispose；core Hub 同时收紧 `dispose` 后的语义（`connect` 无效、getter 返回 `null`）。已在无头 Chrome（真实浏览器）中用 React+StrictMode 验证：init/user/api 事件全部到达，resize 后 generation +1、sheet 保持、表格 DOM 仍有 canvas。
- 修复 Vue `ReferenceError: Cannot access 'currentFile' before initialization`（用户侧表现为 `instance.update is not a function`）：Hub 初始化块曾被放在 `normalizedFiles` / `currentFile` 声明之前，`watch(..., { immediate: true })` 在 setup 同步执行时访问了 TDZ 中的 `const`，导致 setup 抛错、组件无法挂载。现已把整块移动到 `currentFile` / `resolvedUrl` / `previewEvents` 声明之后；无头 Chrome 实测 Vue example：预览正常渲染（canvas=1、tabs=4），切换 sheet 与 resize 后仍保持 sheet 且无异常。
- 自定义渲染器通过 `CustomRendererContext.registerBridge` 接入：三端同构，未调用时 accessor 安全返回 `null` / no-op（10.x）。
- 修复 resize 重建黑屏：`destroyNative` 会清空共享容器，若在创建新控件之后才由 `setNative` 触发，会把新控件 DOM 一并清掉。三端 Xlsx/Csv 统一改为「先 `bridge.releaseNative()` 再创建新实例」，并在 core 的 `RendererBridgeSpec.destroyNative` 上写明边界；`tests/unit/renderer-bridge.test.mjs` 增加回归用例（release 后 `setNative` 不得再次销毁）。

## 人工验收清单

前置：`pnpm dev:vue`（或对应端 example），准备一个多 sheet `.xlsx` 与一个多 sheet `.xls`，以及一个内含 xlsx 的 `.zip`。

1. 首屏初始事件：打开 xlsx 后事件面板出现一次 `init · Sheet1`，`sheets` 为完整列表且顺序与工作簿一致。
2. 用户切换：点击底部 sheet 标签，出现 `user · <新 sheet>`，且只出现一次（无重复）。
3. 受控切换：把 `rendererProps.xlsx.activeSheetName` 从 `Sheet1` 改为 `Sheet2`，渲染器切换并派发一次 `api`；改成不存在的名字时保持不动且无事件。
4. 同值命令：对当前 sheet 调用 `getController().setActiveSheet(当前名)`，仍然派发一次 `api`（强制激活）。
5. resize 保持：切到 `Sheet3` 后拖动窗口改变容器宽度，等待重建（>500ms），仍停留在 `Sheet3` 且派发一次 `init`。
6. 换文件重置：切换到另一个 xlsx，回到第 1 个 sheet（或受控值）并派发 `init`；旧文件事件不再出现。
7. ZIP 内层：打开含 xlsx 的 zip 并预览内层文件，切换 sheet 时事件带 `path: ['目录', '文件.xlsx']`；外层文件事件 `path` 为 `undefined`。
8. xls 一致：对 `.xls` 重复步骤 1–5，`renderer` 字段为 `xlsx`，行为一致。
9. 内存检查：DevTools 中连续 resize 多次，DOM 只存在一个 `.xlsx-spreadsheet-container` 子节点，事件订阅数量不增长。
