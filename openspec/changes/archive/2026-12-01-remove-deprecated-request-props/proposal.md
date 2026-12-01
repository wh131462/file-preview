# Proposal

## Why

1.7.0 引入 `loadFile` / `FileLoader` 之后，旧的 `requestInit`、`requestHandler`、`shouldFetchAsBlob` 一直作为过渡期双入口保留，代码与文档均标注「1.8.0 移除」。当前三端版本已到 1.7.x（vue 1.7.2 / react 1.7.1 / angular 1.7.1），继续保留会带来三个问题：

- 组件层、Angular `RequestService`、内部 fetcher 长期维护两套鉴权路径；
- 文档同时描述新旧写法，宿主不知道该用哪个；
- 三端实现与文档已出现版本漂移，越晚清理成本越高。

## What Changes

- **BREAKING** 移除 Vue / React / Angular 三端 `FilePreviewContent`、`FilePreviewEmbed`、`FilePreviewModal` 上的 `requestInit`、`requestHandler`、`shouldFetchAsBlob` props，以及对应的废弃告警代码。
- **BREAKING** 内部请求层收敛：Vue `provideRequestContext`、React `RequestProvider`、Angular `RequestService` 只保留 `loadFile` 与错误上报；删除 `needsBlobUrl` / `resolveBlobUrl` 等旧分支。
- **BREAKING** 组件层与 core 公共导出移除 `ShouldFetchAsBlob` 类型；`tests/contracts/public-api.test.mjs` 的三端类型断言同步删除。
- 取数统一走 `loadFile`；简单鉴权可由 core 的 `withHeaders` 包装返回的 `Blob`/`{ url }`。
- 保留 core 的 `createFetcher`、`RequestOptions`、`RequestInitFactory`、`RequestHandler`：库内文档类渲染器与宿主自定义渲染器仍需该工具函数，但它们不再属于组件 API。
- 文档与三端示例删除旧参数，补充 `requestInit / requestHandler / shouldFetchAsBlob → loadFile` 迁移表。
- 版本：按既有承诺在 **1.8.0** 发布三端（core 同步小版本）。

## Capabilities

### New Capabilities

- `file-loading`: 组件内容取数的唯一入口与生命周期契约——`loadFile` 的返回值、`blob:` URL 归属、鉴权注入方式，以及组件 API 与工具函数（`createFetcher`）的边界。

### Modified Capabilities

<!-- 既有 capability 的 spec 级需求不变；本次只移除组件公共 API，行为契约由新 capability 承载 -->

## Impact

**组件 API（破坏性）**
- Vue：`FilePreviewContent.vue` / `FilePreviewEmbed.vue` / `FilePreviewModal.vue`、`composables/useRequest.ts`、`types.ts`、`index.ts`
- React：`FilePreviewContent.tsx` / `FilePreviewEmbed.tsx` / `FilePreviewModal.tsx`、`RequestContext.tsx`、`types.ts`、`index.ts`
- Angular：`file-preview-content.ts` / `file-preview-embed.ts` / `file-preview-modal.ts`、`di/request.service.ts`、`types.ts`、`index.ts`

**core**
- `packages/file-preview-core/src/types.ts`、`index.ts`：移除 `ShouldFetchAsBlob` 公共类型；保留 `createFetcher` 相关类型

**内部行为变化（需在发布说明标注）**
- 渲染器内部的 fetcher 只做普通 `fetch`，不再继承宿主的 `requestInit` / `requestHandler`。依赖旧参数给 pdf.js / docx 等取数注入鉴权头的宿主，必须改用 `loadFile` 返回 `Blob`；否则会出现 401，且不会回退到旧参数。

**测试 / 文档 / 示例**
- `tests/contracts/public-api.test.mjs`、三端 example、`packages/docs/guide/authentication.md`、`packages/docs/api/components.md`、`types.md`、`utils.md`、三端 README（中/英）

**版本**
- `@eternalheart/react-file-preview` / `vue-file-preview` / `angular-file-preview` → 1.8.0；`@eternalheart/file-preview-core` → 0.2.0（公共类型有删除）
