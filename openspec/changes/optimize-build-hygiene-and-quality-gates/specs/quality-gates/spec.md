# Spec Delta

## ADDED Requirements

### Requirement: Angular 源码纳入 lint
根级 `pnpm lint` SHALL 同时检查 `packages/angular-file-preview` 与 `packages/angular-example` 的 TypeScript 源码，并以 warning 为失败。

#### Scenario: Angular 代码违反规则
- **WHEN** Angular 包源码中存在未使用变量或无效的 `eslint-disable` 指令
- **THEN** `pnpm lint` MUST 以非零退出码失败

### Requirement: CI 自动执行质量门禁
仓库 SHALL 在 Pull Request 与 master 分支 push 时自动执行 `pnpm lint`、`pnpm test` 与 `pnpm build:lib`，任一失败即判定 CI 失败。

#### Scenario: PR 引入 lint 错误
- **WHEN** 提交的 Pull Request 导致 `pnpm lint` 失败
- **THEN** CI 检查 MUST 显示失败

#### Scenario: 库构建失败
- **WHEN** 推送到 master 的提交导致 `pnpm build:lib` 失败
- **THEN** CI 检查 MUST 显示失败
