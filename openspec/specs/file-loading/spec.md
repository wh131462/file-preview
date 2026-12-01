# file-loading Specification

## Purpose

定义预览组件获取文件内容的唯一契约：宿主通过 `loadFile` 决定内容如何取得，库内负责 `Blob` 转 `blob:` URL 的生命周期；同时界定组件 API 与工具函数（`createFetcher`）的边界，避免组件层再出现第二套请求配置。

## Requirements

### Requirement: 组件内容取数 SHALL 只由 loadFile 或文件 URL 决定

组件的公共 API MUST 只提供 `loadFile`（`FileLoader`）作为内容注入入口。未提供 `loadFile` 时，组件 MUST 直接使用 `PreviewFile.url`。组件 MUST NOT 再读取任何请求层旧参数。

#### Scenario: 提供 loadFile 并返回 Blob
- **WHEN** 宿主传入 `loadFile: async () => new Blob([...])`
- **THEN** 组件 MUST 使用该 Blob 的内容渲染，不得再对 `file.url` 发起请求

#### Scenario: 提供 loadFile 并返回直链
- **WHEN** 宿主传入 `loadFile: async () => ({ url: preSignedUrl })`
- **THEN** 组件 MUST 直接消费该 URL
- **AND** 该 URL 的生命周期 MUST 由调用方管理，库内不得 revoke

#### Scenario: 未提供 loadFile
- **WHEN** 宿主未传 `loadFile`
- **THEN** 组件 MUST 使用 `PreviewFile.url` 作为内容来源
- **AND** 对需要鉴权的 URL MUST NOT 期望组件自动注入请求头

### Requirement: loadFile 返回 Blob 时库内 SHALL 管理 blob URL 生命周期

`loadFile` 返回 `Blob` 时，库内 MUST 创建对应的 `blob:` URL，并在文件切换、组件卸载或重新解析时释放；同一 URL MUST NOT 被重复释放。

#### Scenario: 切换文件释放旧 blob
- **WHEN** 当前文件通过 `loadFile` 得到 `blob:` URL，宿主切换到另一个文件
- **THEN** 旧 `blob:` URL MUST 被 revoke
- **AND** 新文件 MUST 重新走 `loadFile`

#### Scenario: 组件卸载
- **WHEN** 预览组件卸载
- **THEN** 由 `loadFile` 产生的 `blob:` URL MUST 被 revoke

### Requirement: loadFile 的取消与错误 SHALL 与既有事件语义一致

`loadFile` MUST 收到 `{ signal }`；切换文件或卸载时 MUST abort。主动取消（`AbortError`）MUST NOT 触发 `error` 事件；其他失败 MUST 触发一次 `error`，阶段为 `request`。

#### Scenario: 切换文件触发取消
- **WHEN** 上一次 `loadFile` 尚未完成，宿主切换文件
- **THEN** 上一次调用的 `signal` MUST 被 abort
- **AND** 该次调用产生的错误 MUST NOT 计入当前文件

#### Scenario: loadFile 抛错
- **WHEN** `loadFile` 抛出非 `AbortError` 的异常
- **THEN** 组件 MUST 通过 `error` 事件上报一次，`stage` 为 `request`

### Requirement: 组件公共 API MUST NOT 再提供旧请求参数

Vue / React / Angular 的 `FilePreviewContent`、`FilePreviewEmbed`、`FilePreviewModal` MUST NOT 声明 `requestInit`、`requestHandler`、`shouldFetchAsBlob`。组件层公共类型 MUST NOT 导出 `ShouldFetchAsBlob`。

#### Scenario: 旧代码仍传旧参数
- **WHEN** 宿主（JS 或未类型检查的模板）继续传入 `requestInit` / `requestHandler` / `shouldFetchAsBlob`
- **THEN** 组件 MUST NOT 读取这些值
- **AND** 请求行为 MUST 等同于未传（不注入 headers、不转 blob）

#### Scenario: TypeScript 升级
- **WHEN** 宿主使用 TypeScript 或 Angular 模板类型检查
- **THEN** 传入旧参数 MUST 在编译期报错

### Requirement: 组件内部取数 SHALL 不继承宿主请求配置

组件内部渲染器（文档、PDF、ZIP 内嵌等）需要自行拉取解析出的 URL 时，MUST 使用普通 `fetch` 语义，MUST NOT 隐式注入宿主的鉴权配置。需要鉴权的场景 MUST 通过 `loadFile` 提供内容。

#### Scenario: 内部渲染器拉取
- **WHEN** 文档类渲染器需要读取 `file.url` 指向的内容且未配置 `loadFile`
- **THEN** 请求 MUST 为不带自定义 header 的普通 `fetch`

### Requirement: 工具函数 SHALL 保留独立的请求配置能力

core 的 `createFetcher` / `RequestOptions` / `RequestInitFactory` / `RequestHandler` MUST 保留，用于库内文档渲染器与宿主自定义渲染器；这些类型 MUST NOT 再作为组件 props 暴露。

#### Scenario: createFetcher 仍可配置
- **WHEN** 宿主或自定义渲染器调用 `createFetcher({ requestInit })`
- **THEN** 返回的 fetcher MUST 在该调用范围内带上注入的配置
- **AND** 公共类型导出 MUST 与已有契约测试一致（`ShouldFetchAsBlob` 除外）

#### Scenario: 组件入口导出检查
- **WHEN** 检查三端包入口
- **THEN** `ShouldFetchAsBlob` MUST 不再出现在任何框架包的公共类型导出中
- **AND** `RequestInitFactory` / `RequestHandler` MUST 仍可导出（工具函数使用）

### Requirement: 三端行为 SHALL 一致

Vue、React、Angular 的取数入口、`blob:` 生命周期、取消语义与错误上报 MUST 保持一致。

#### Scenario: 同一场景跨框架
- **WHEN** 同一宿主分别使用 Vue / React / Angular 版本并传入等价的 `loadFile`
- **THEN** 渲染结果、`error` / `rendered` 事件的触发次数与阶段 MUST 一致
