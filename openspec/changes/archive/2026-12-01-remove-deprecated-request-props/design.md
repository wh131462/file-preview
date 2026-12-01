# Design

## Context

- 见 proposal.md「Why」。当前组件层存在两套取数配置：`loadFile` 与旧的 `requestInit` / `requestHandler` / `shouldFetchAsBlob`。
- 三端实现方式不同：Vue 用 `provideRequestContext` + `useResolvedUrl`；React 用 `RequestProvider` + `useResolvedUrl`；Angular 用组件级 `RequestService` + `needsBlobUrl`。旧参数已深入到三处内部 fetcher。
- core 的 `createFetcher` / `RequestOptions` / `RequestInitFactory` / `RequestHandler` 同时服务组件与工具调用，不能随组件 props 一起删除。
- 三个旧参数在代码注释与文档中均承诺「1.8.0 移除」；三端当前版本为 1.7.1 / 1.7.2 / 1.7.1。

## Goals / Non-Goals

**Goals**

- 组件层只剩一个内容入口（`loadFile`），类型与运行时都不再接受旧参数。
- 内部请求层不再继承宿主鉴权配置，避免「半套鉴权」的隐性行为。
- 保留工具函数的请求配置能力，公共导出与契约测试一致。
- 三端代码结构与行为收敛（删除 `needsBlobUrl` / `resolveBlobUrl` / 旧合并分支）。

**Non-Goals**

- 不移除 `createFetcher`、`withHeaders`、`fetchAsBlobUrl` 等工具函数。
- 不改变 `loadFile` 已有语义（Blob / `{ url }`、abort、错误阶段）。
- 不新增运行时兼容 shim 或自动迁移。
- 不调整渲染器实现与渲染行为。

## Decisions

### 1. 直接删除，不保留运行期兼容层

**决策**：删除 props 与内部字段，不做 `requestInit → loadFile` 的自动映射。

**理由**：

- 两者语义不等价：`requestInit` 作用于「库内所有 fetch」，`loadFile` 只负责主文件一次取数；自动映射无法覆盖子资源、嵌套 ZIP、文档渲染器内部请求。
- 已承诺 1.8.0 移除，继续保留只会推迟同样的迁移成本。
- 静默忽略比"看似生效但只对部分请求生效"更可预测：类型检查会在编译期失败，迁移文档给出明确映射。

**被否决方案**：保留旧参数但打印一次性警告（继续双入口）；把旧参数转换为默认 `withHeaders` 的 `loadFile`（无法覆盖非组件调用与子资源请求）。

### 2. `ShouldFetchAsBlob` 从组件与 core 公共导出移除

**决策**：删除 `ShouldFetchAsBlob` 类型及其在 core、三端 `index.ts` / `types.ts` 的导出；`fetchAsBlobUrl` 作为工具函数保留。

**理由**：该类型只服务组件旧 prop，删除组件 prop 后不再有公共语义；保留会诱导宿主继续使用已失效的配置。`fetchAsBlobUrl` 仍可被自定义渲染器复用。

**代价**：core 属破坏性变更，需小版本号 + 契约测试同步。

### 3. 内部 fetcher 保留，但只承担普通请求与错误包装

**决策**：Vue `provideRequestContext`、React `RequestProvider`、Angular `RequestService` 仍提供 `fetcher`，构造为 `createFetcher({ onRequestError })`，不再传入 `requestInit` / `requestHandler`。

**理由**：文档类、PDF、ZIP 内嵌渲染器仍需拉取解析后的 URL（可能是 `blob:`、同源 URL 或宿主自管直链），删除 fetcher 会牵动所有渲染器；保留一个「无鉴权、只做错误包装」的 fetcher 最小化改动面。

**被否决方案**：让渲染器直接调用裸 `fetch`（丢失统一的 `PreviewRequestError` 包装与阶段推断）。

### 4. Angular 保留 `RequestService`，只删旧字段与旧解析方法

**决策**：删除 `RequestContextOptions` 中的三个字段、`shouldFetchAsBlob` 计算属性、`needsBlobUrl`、`resolveBlobUrl`；保留 `fetcher`、`downloadFetcher`、`loadFile`、`resolveWithLoader`。

**理由**：服务同时承载 `loadFile`、下载 fetcher 与事件上报；整体删除会波及所有 Angular 渲染器。`resolveBlobUrl` 仅服务旧的 shouldFetchAsBlob 路径，与 `loadFile` 重复。

### 5. 组件层不增加运行时旧参数探测

**决策**：不在 Vue/React 运行时读取 attrs 判断是否传了旧参数。

**理由**：Vue 会把未声明 props 落入 attrs，React 会忽略未知属性，Angular 在模板编译期报错；统一的运行时探测容易误报（如 `data-*` 或透传属性），收益低于迁移文档。

**替代**：迁移文档 + 发布说明 + 三端示例。

### 6. 版本策略：按承诺发布 1.8.0

**决策**：三端发 1.8.0，core 发 0.2.0；发布说明以 **BREAKING** 标注组件 API 删除。

**理由**：代码注释与在线文档已对用户承诺 1.8.0，改版本号会造成二次预期落空。严格 semver 下删除公共 API 应进 major，但本仓库 1.x 已把 1.8.0 作为既定迁移节点。

**被否决方案**：改为 2.0.0（更符合 semver，但推翻已公开承诺，且需要额外协调三端）。

## Risks / Trade-offs

| 风险 | 缓解 |
|---|---|
| 宿主曾依赖 `requestInit` 给 pdf.js / docx 等**内部请求**注入鉴权头，升级后静默 401 | 迁移文档明确「内部请求不再继承鉴权」；示例改为 `loadFile` 返回 Blob；发布说明置顶 BREAKING |
| 旧参数在 Vue/React 被静默忽略，问题延迟暴露 | TypeScript 编译期即报错；文档与 README 同步删除旧写法 |
| 误删 `RequestInitFactory` / `RequestHandler` 导致 `createFetcher` 公共 API 断裂 | 契约测试保留这两个类型导出；任务中单列验证 |
| 三端实现漂移（Vue/React/Angular 各删一遍） | 每个框架一组任务，各自跑类型检查；末尾做三端行为一致性检查 |
| Angular 模板严格类型导致宿主升级即编译失败 | 属于预期破坏；迁移表给等价 `[loadFile]` 写法 |
| core 0.2.0 与三端 1.8.0 版本不同步 | 发布工作流里成对升级；core 只删类型，不影响运行时 |

## Migration Plan

| 旧用法 | 新写法 |
|---|---|
| `requestInit={{ headers: { Authorization } }}` | `loadFile={async (file) => ({ url: await signedUrl(file) })}`，或 `loadFile={async (file) => withHeaders(...)}` 返回 Blob |
| `requestHandler={(url, init) => axios.get(url, init)}` | 在 `loadFile` 内用同一 HTTP 客户端取回 `Blob` 并返回 |
| `shouldFetchAsBlob={() => true}` | 删除；改为 `loadFile` 统一返回 Blob，image/video/audio/pdf 自动消费 `blob:` URL |
| 仅用于下载鉴权 | 保留 `onDownload` 自定义实现；`downloadFetcher` 仍为普通 fetch |

**发布顺序**：core 0.2.0 → 三端 1.8.0；三端 `package.json` peer 依赖保持 `@eternalheart/file-preview-core` 工作区版本。

**回滚**：回退本 change 并恢复 1.7.x 发布；旧参数删除后无数据迁移，回滚成本仅版本降级。

## Open Questions

无。版本策略、类型删除范围、内部 fetcher 保留方式均已在 Decisions 中定案。
