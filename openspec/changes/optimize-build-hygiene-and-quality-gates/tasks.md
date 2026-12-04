# Tasks

## 1. 解码 Worker 按需加载

- [x] 1.1 新增 `packages/file-preview-core/src/workers/imageDecoderWorkerFactory.ts`，静态导入 inline Worker 并导出工厂函数；`workerClient.ts` 改为动态导入工厂、缓存 Promise，失败时清空缓存并以 `image.worker_create_failed` 拒绝（验证：`pnpm --filter @eternalheart/file-preview-core build` 通过，`lib/index.mjs` 中不再包含 `data:text/javascript;base64`）
- [x] 1.2 重新构建 React / Vue / Angular 库，确认主入口 chunk 不含图片解码 Worker 的 base64，Worker 位于独立 chunk（验证：对产物 grep `data:text/javascript;base64`，并对比主入口 chunk 体积）

## 2. Core 构建产物清理

- [x] 2.1 在 `packages/file-preview-core/vite.config.ts` 中新增清理历史 chunk 的插件（验证：构建后 `lib/` 根目录每种格式只剩一份 `jp2Loader-*`，`.d.ts` 仍在）

## 3. 质量门禁

- [x] 3.1 `eslint.config.js` 移除对 Angular 包的忽略，并删除 6 处无效的 `eslint-disable` 注释（验证：`pnpm lint` 退出码为 0）
- [x] 3.2 新增 `.github/workflows/ci.yml`，在 PR 与 master push 时执行 lint / test / build:lib（验证：YAML 结构正确，命令与本地验证一致）

## 4. 整体验证

- [x] 4.1 本地执行 `pnpm lint`、`pnpm test`、`pnpm build:lib` 全部通过
