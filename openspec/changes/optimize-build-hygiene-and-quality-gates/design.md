# Design

## Context

- `workerClient.ts` 用静态 `import Worker from './imageDecoder.worker?worker&inline'`，并且由 Core 主入口导出。Core 只有单一入口，适配层会把整份 Core 打进主入口共享 chunk。结果是这段 Worker base64 必然进入主入口。
- `jp2Loader.ts` 已有现成的可用模式：Loader 模块本身被动态导入，模块内部再静态导入 `?worker&inline`。适配层重新打包后，它会成为一个独立的懒加载 chunk。
- Core 的 `vite.config.ts` 注释说明，`emptyOutDir: false` 是为了避免清空 lib 时与 ng-packagr watch 竞争。
- 当前的 `pnpm lint` 与 `pnpm test` 基线均通过；把 Angular 纳入 lint 后，仅新增 6 处无效 disable 指令报错。

## Goals / Non-Goals

**Goals:**
- 把解码 Worker 移出主入口 chunk，公共 API 零变化。
- Core 的 lib 不再堆积历史 chunk，并且不引入与 watch 的竞争。
- 建立 PR 阶段的 lint / test / build 门禁，并把 Angular 纳入 lint。

**Non-Goals:**
- 不改变 PDF 相关导出（`pdfjs`、`configurePdfjs`）。
- 不调整零配置依赖策略，也不把依赖改为 optional peer。
- 不做常规体积优化，例如 Core 多入口、拆分老版 Office 解析器。
- 不为 `.vue` 文件引入 lint（需要新增 `vue-eslint-parser` 依赖），不开启 `exhaustive-deps`。

## Decisions

1. **拆出 Worker 工厂模块，而不是直接动态导入 `?worker&inline`**
   - 新增 `workers/imageDecoderWorkerFactory.ts`：静态导入 inline Worker，并导出 `createImageDecoderWorker()`。
   - `workerClient.ts` 通过 `import('./imageDecoderWorkerFactory')` 懒加载工厂，并缓存加载结果的 Promise；加载失败时清空缓存，允许重试。
   - 理由：与 `jp2Loader` 的模式一致，已被证明能在适配层重新打包后正确拆成 chunk；同时沿用现有的 `@ts-ignore` 静态导入写法，不需要为带查询参数的动态导入补类型声明。

2. **用插件清理历史 chunk，而不是在构建前清空 lib**
   - 在 Core 的 Vite 配置中加入插件：`generateBundle` 记录所有输出格式的产物文件名；`closeBundle` 删除 `lib/` 根目录中不在记录内的 `.js` / `.mjs` / `.cjs` 文件。
   - 理由：只删除本次未产出的文件，不会在构建过程中让当前文件消失，因此不会与 watch 竞争；`.d.ts` 不受影响。

3. **CI 与现有 `deploy.yml` 保持一致**
   - 使用 Node 22，通过 `npm install -g pnpm` 安装 pnpm，再执行 `pnpm install`。
   - 依次执行 `pnpm lint`、`pnpm test`、`pnpm build:lib`。

## Risks / Trade-offs

- [首次预览 HEIC / RAW / PSD 多一次 chunk 请求] → 只影响这几种格式，额外延迟很小；其他格式的首屏体积明显下降。
- [插件误删 lib 根目录下的手工文件] → 只匹配 JS 扩展名，而 lib 根目录的 JS 全部由 Vite 产出，风险可控。
- [CI 中 `build:lib` 耗时较长] → 可接受；后续可按需加缓存。
