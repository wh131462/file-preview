# Spec Delta

## ADDED Requirements

### Requirement: Core 构建产物不残留历史 chunk
`@eternalheart/file-preview-core` 每次构建完成后，`lib/` 根目录 SHALL 只包含本次构建产出的 JavaScript 文件；历史构建遗留的 hash chunk MUST 被清理。类型声明文件 MUST NOT 被清理。

#### Scenario: 重复构建不累积 chunk
- **WHEN** 源码变更后连续执行两次 `pnpm --filter @eternalheart/file-preview-core build`
- **THEN** `lib/` 根目录中每个 chunk 前缀（如 `jp2Loader-`）在每种格式下 MUST 只存在一份

#### Scenario: 保留类型声明
- **WHEN** Core 构建完成
- **THEN** `lib/index.d.ts` 及其他 `.d.ts` 文件 SHALL 仍然存在
