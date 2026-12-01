# Tasks

## 1. core 公共契约

- [x] 1.1 删除 `packages/file-preview-core/src/types.ts` 中的 `ShouldFetchAsBlob` 类型及其 JSDoc，并从 `src/index.ts` 移除该类型导出；验证：`cd packages/file-preview-core && npx tsc --noEmit -p tsconfig.json` 通过，且 `grep -rn "ShouldFetchAsBlob" packages/file-preview-core/src` 无结果
- [x] 1.2 确认 `createFetcher`、`RequestOptions`、`RequestInitFactory`、`RequestHandler`、`fetchAsBlobUrl` 仍保留导出；验证：`pnpm --filter @eternalheart/file-preview-core build` 通过，`node -e "import('./packages/file-preview-core/lib/index.mjs').then(m=>{if(!m.createFetcher||!m.fetchAsBlobUrl)process.exit(1)})"` 成功

## 2. Vue 组件

- [x] 2.1 从 `FilePreviewContent.vue`、`FilePreviewEmbed.vue`、`FilePreviewModal.vue` 删除 `requestInit` / `requestHandler` / `shouldFetchAsBlob` props、默认值与 `warnDeprecatedRequestProps`；验证：`cd packages/vue-file-preview && npx vue-tsc --project tsconfig.json --noEmit` 通过
- [x] 2.2 收敛 `composables/useRequest.ts`：`RequestContextValue` 只保留 `fetcher` + `loadFile`，`provideRequestContext` 只接受 `{ loadFile, onRequestError }`，内部 `createFetcher({ onRequestError })`；删除 `useResolvedUrl` 中的 `shouldFetchAsBlob` 分支与 `fetchAsBlobUrl` 调用；验证：`grep -rn "shouldFetchAsBlob\|requestInit\|requestHandler" packages/vue-file-preview/src` 无结果，`npx vue-tsc` 通过
- [x] 2.3 从 `types.ts` / `index.ts` 移除 `ShouldFetchAsBlob` 导出，保留 `RequestInitFactory` / `RequestHandler`（`createFetcher` 用法）；验证：`grep -n "ShouldFetchAsBlob" packages/vue-file-preview/src/index.ts packages/vue-file-preview/src/types.ts` 无结果，`npx vue-tsc` 通过
- [x] 2.4 更新 Vue example 与 `packages/vue-file-preview/README*.md`：删除旧参数示例，补 `loadFile` 迁移说明；验证：`pnpm --filter @eternalheart/vue-file-preview-example build` 通过，`grep -rn "requestInit\|requestHandler\|shouldFetchAsBlob" packages/vue-example/src packages/vue-file-preview/README*.md` 无结果

## 3. React 组件

- [x] 3.1 从 `FilePreviewContent.tsx`、`FilePreviewEmbed.tsx`、`FilePreviewModal.tsx` 删除三个旧 props、默认值与 `warnDeprecatedRequestProps`；验证：`cd packages/react-file-preview && npx tsc --noEmit -p tsconfig.json` 通过
- [x] 3.2 收敛 `RequestContext.tsx`：`RequestProviderProps` 只保留 `loadFile` / `onRequestError` / `children`，内部 `createFetcher({ onRequestError })`；删除 `useResolvedUrl` 中的 `shouldFetchAsBlob` / `fetchAsBlobUrl` 分支；验证：`grep -rn "shouldFetchAsBlob\|requestInit\|requestHandler" packages/react-file-preview/src` 无结果，`npx tsc --noEmit` 通过
- [x] 3.3 从 `types.ts` / `index.ts` 移除 `ShouldFetchAsBlob` 导出，保留 `RequestInitFactory` / `RequestHandler`；验证：`grep -n "ShouldFetchAsBlob" packages/react-file-preview/src/index.ts packages/react-file-preview/src/types.ts` 无结果，`npx tsc --noEmit` 通过
- [x] 3.4 更新 React example 与 `packages/react-file-preview/README*.md`；验证：`pnpm --filter @eternalheart/react-file-preview-example build` 通过，仓库内 `grep -rn "requestInit\|requestHandler\|shouldFetchAsBlob" packages/example/src packages/react-file-preview/README*.md` 无结果

## 4. Angular 组件

- [x] 4.1 从 `file-preview-content.ts`、`file-preview-embed.ts`、`file-preview-modal.ts` 删除三个旧 inputs 与废弃告警；验证：`cd packages/angular-file-preview && npx tsc --noEmit -p tsconfig.json` 通过
- [x] 4.2 收敛 `di/request.service.ts`：删除 `requestInit` / `requestHandler` / `shouldFetchAsBlob` 字段、`shouldFetchAsBlob` 计算属性、`resolveBlobUrl`、`needsBlobUrl`；`fetcher` / `downloadFetcher` 改为 `createFetcher({ onRequestError })`；验证：`grep -rn "shouldFetchAsBlob\|requestInit\|requestHandler\|needsBlobUrl\|resolveBlobUrl" packages/angular-file-preview/src` 无结果，`npx tsc --noEmit` 通过
- [x] 4.3 从 `types.ts` / `index.ts` 移除 `ShouldFetchAsBlob` 导出，保留 `RequestInitFactory` / `RequestHandler`；验证：`grep -n "ShouldFetchAsBlob" packages/angular-file-preview/src/index.ts packages/angular-file-preview/src/types.ts` 无结果，`npx tsc --noEmit` 通过
- [x] 4.4 更新 Angular example 与 `packages/angular-file-preview/README*.md`；验证：`pnpm --filter @eternalheart/angular-file-preview-example build` 通过，`grep -rn "requestInit\|requestHandler\|shouldFetchAsBlob" packages/angular-example/src packages/angular-file-preview/README*.md` 无结果

## 5. 文档站点

- [x] 5.1 重写 `packages/docs/guide/authentication.md`：删除「1.8.0 移除」旧参数段落，改为 `loadFile` 唯一入口 + `withHeaders` 示例 + 迁移表（`requestInit` / `requestHandler` / `shouldFetchAsBlob → loadFile`）；验证：`grep -n "requestInit\|requestHandler\|shouldFetchAsBlob" packages/docs/guide/authentication.md` 仅出现在迁移表行
- [x] 5.2 更新 `packages/docs/api/components.md`、`types.md`、`utils.md`：删除三个废弃 prop 与 `ShouldFetchAsBlob` 段落，保留 `createFetcher` / `RequestOptions` 说明；验证：三份文档中不再出现「1.8.0 移除」字样，且 `grep -c "ShouldFetchAsBlob"` 为 0
- [x] 5.3 在 `packages/docs/guide/authentication.md` 增加 warning「内部渲染器请求不再继承鉴权配置」，替代原计划的 renderer-events/README 落点；验证：文档中存在该 warning，参考链接指向 `loadFile` / `FileLoader` / `createFetcher`

## 6. 契约与集成验证

- [x] 6.1 更新 `tests/contracts/public-api.test.mjs`：从 `requiredFrameworkTypes` 删除 `ShouldFetchAsBlob`，保留 `RequestInitFactory` / `RequestHandler`；验证：`pnpm --filter @eternalheart/file-preview-core build && node --test tests/contracts/*.test.mjs` 通过
- [x] 6.2 全仓检查旧参数残留（排除历史归档、CHANGELOG、迁移文档）：`grep -rn "requestInit\|requestHandler\|shouldFetchAsBlob" packages --include=*.ts --include=*.tsx --include=*.vue --include=*.md | grep -v node_modules | grep -v "/lib/" | grep -v archive` 无组件源码命中；验证：实际仅 `core/src/utils/request.ts`、`core/src/types.ts`（工具函数）与迁移文档保留旧词，组件源码已无命中
- [x] 6.3 三端构建与示例构建通过：`pnpm build:lib && pnpm build:example && pnpm build:example:vue && pnpm build:example:angular`；验证：命令退出码为 0
- [x] 6.4 运行 `pnpm lint` 与 `pnpm test`；验证：lint 无错误，测试全部通过（含归档前新增的公共 API 契约）

## Workflow follow-up

- 版本发布：三端 `package.json` 升级到 `1.8.0`（`pnpm version:minor:react|vue|angular`），core 升级到 `0.2.0`
- 发布说明：置顶 **BREAKING**，附迁移表与「内部请求不再继承鉴权」说明
- 归档：`openspec archive 2026-12-01-remove-deprecated-request-props`
