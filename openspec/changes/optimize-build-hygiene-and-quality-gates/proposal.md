# Proposal

## Why

架构审查发现三处可低风险修复的问题：

1. Core 的高级图片解码 Worker（打包了 heic2any / ag-psd / utif，内联为约 2.35 MB 的 base64）被**静态**导入，导致 React / Vue / Angular 主入口 chunk 异常膨胀。只预览文本或图片的使用方也要下载这段代码。
2. Core 构建保留了 `emptyOutDir: false`，历史 hash chunk 不断堆积（`lib/` 已达 36 MB，其中有 12 份旧的 `jp2Loader-*`）。
3. 仓库没有任何 PR / push 阶段的质量门禁 CI；ESLint 还把 Angular 包整体排除在外。

本次只处理“异常体积”和“工程质量门禁”。以下内容维持现状，不在本次范围：PDF 相关导出、零配置依赖策略、常规体积优化。

## What Changes

- 高级图片解码 Worker 改为在首次调用 `decodeInWorker` 时动态加载。公共 API 的签名和行为不变。
- Core 构建结束后清理 `lib/` 根目录中本次未产出的历史 JS chunk。保留 `emptyOutDir: false`，以免与 ng-packagr watch 竞争。
- ESLint 不再排除 `packages/angular-file-preview` 与 `packages/angular-example`，并清理其中无效的 `eslint-disable` 指令。
- 新增 CI 工作流：在 PR 与 master push 时执行 `pnpm lint`、`pnpm test`、`pnpm build:lib`。

无 **BREAKING** 变更。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `advanced-image-worker-decoding`：新增“解码 Worker 按需加载、不进入主入口 chunk”的要求。
- `bundle-optimization`：新增“Core 构建产物不残留历史 chunk”的要求。
- `quality-gates`：新增“Angular 源码纳入 lint”与“CI 自动执行质量门禁”的要求。

## Impact

- `packages/file-preview-core/src/workers/`：拆出 Worker 工厂模块，`workerClient.ts` 改为动态导入该模块。
- `packages/file-preview-core/vite.config.ts`：新增清理历史 chunk 的构建插件。
- `eslint.config.js`，以及 Angular 包中 6 处无效的 disable 注释。
- `.github/workflows/ci.yml`（新增）。
- 不新增依赖，不改变任何公开导出。
