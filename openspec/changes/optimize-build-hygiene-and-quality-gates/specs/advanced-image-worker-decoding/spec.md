# Spec Delta

## ADDED Requirements

### Requirement: 解码 Worker 按需加载
高级图片解码 Worker 的代码（含 HEIC / RAW / PSD 解码库）SHALL 仅在首次需要 Worker 解码时加载，MUST NOT 出现在 React / Vue / Angular 发布包的主入口 chunk 中。`decodeInWorker` 与 `shouldUseWorker` 的签名和错误语义 SHALL 保持不变。

#### Scenario: 主入口不包含解码 Worker
- **WHEN** 完成 React、Vue 或 Angular 包的 ESM 构建
- **THEN** 主入口及其静态依赖的 chunk 中 MUST NOT 包含内联的图片解码 Worker base64 字符串

#### Scenario: 首次 Worker 解码时加载
- **WHEN** 用户首次预览需要 Worker 解码的图片（如 HEIC）
- **THEN** 浏览器 SHALL 按需加载解码 Worker 所在 chunk，并完成解码

#### Scenario: Worker 模块加载失败
- **WHEN** 解码 Worker 所在 chunk 加载失败或 Worker 创建失败
- **THEN** `decodeInWorker` MUST 以 `image.worker_create_failed` 错误拒绝
- **AND** 之后的调用 SHALL 允许重新尝试加载
