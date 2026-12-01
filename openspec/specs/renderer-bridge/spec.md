# renderer-bridge Specification

## Purpose

定义内置渲染器与宿主之间的统一出口：Content 级事件 Hub、渲染器桥接契约（`attach`、原生实例代次与销毁）、宿主访问接口，以及 `rendererProps` / `rendererHooks` 受控参数通道。订阅必须跨文件切换与渲染器重建存活，事件名不枚举。

## Requirements

### Requirement: 组件实例 SHALL 暴露稳定的渲染器访问接口

`FilePreviewContent` / `FilePreviewEmbed` / `FilePreviewModal` 的实例 SHALL 提供统一的访问接口：`on`、`onAny`、`getRendererId`、`getState`、`getNativeInstance`、`onNativeInstanceChange`、`getController`。接口 MUST 在组件挂载后立即可调用，不得依赖渲染器 chunk 是否已加载。

#### Scenario: 渲染器尚未加载时调用
- **WHEN** 宿主在组件挂载后立即调用 `preview.on('xlsx:sheet-change', cb)`
- **THEN** 系统 MUST 正常完成订阅，不抛错
- **AND** 渲染器加载完成后 MUST 按订阅派发事件

#### Scenario: 未匹配到渲染器
- **WHEN** 当前文件落到 `Unsupported` 或自定义渲染器未注册 bridge
- **THEN** `getRendererId()` MUST 返回 `null`，`getNativeInstance()` MUST 返回 `null`
- **AND** `on` / `onAny` MUST 保持可用且不报错

### Requirement: 订阅 SHALL 跨渲染器重建与文件切换存活

宿主订阅 MUST 绑定在 Content 级生命周期上，不随渲染器组件重建或文件切换失效。

#### Scenario: 切换文件
- **WHEN** 宿主已订阅 `onAny`，随后切换到另一个文件
- **THEN** 订阅 MUST 继续有效
- **AND** 新文件的事件 MUST 携带新的 `file` / `index`

#### Scenario: 渲染器因文件切换被重挂
- **WHEN** 框架在换文件时重建渲染器组件（Vue 侧 `:key="currentFile?.url"`）
- **THEN** 宿主订阅 MUST NOT 丢失
- **AND** 旧渲染器实例的迟到事件 MUST 被丢弃

### Requirement: 事件信封 SHALL 框架无关且只含纯数据

派发的事件 MUST 使用统一信封：`{ renderer, type, source, generation, file, index, path?, payload? }`。`source` MUST 取 `init | user | api | native` 之一。

#### Scenario: 事件字段完整性
- **WHEN** 任意渲染器派发事件
- **THEN** `renderer`、`type`、`source`、`generation`、`file`、`index` MUST 存在
- **AND** `payload` MUST NOT 包含原生实例或 DOM 节点

#### Scenario: 事件命名约定
- **WHEN** 渲染器派发的事件名不以 `${rendererId}:` 开头
- **THEN** 开发环境 MUST 输出一次警告，生产环境静默
- **AND** 事件 MUST 仍然派发（约定不做运行时拦截）

### Requirement: 晚订阅 SHALL 可回放最近一次事件

`on` / `onAny` 接受 `SubscribeOptions.replay`；开启时 MUST 同步补发该 `(renderer, type)` 最近一次事件（若存在）。

#### Scenario: 首屏事件早于宿主订阅
- **WHEN** 初始状态事件在宿主订阅前派发，随后宿主以 `{ replay: true }` 订阅
- **THEN** 回调 MUST 立即收到最近一次事件
- **AND** `generation` MUST 与当前代次一致

#### Scenario: 换文件后回放
- **WHEN** 切换文件后宿主以 `replay: true` 重新订阅
- **THEN** 系统 MUST NOT 回放上一个文件缓存的事件
- **AND** 缓存 MUST 在新文件初始事件到达后更新

### Requirement: 订阅管理 SHALL 幂等且可预期

同一回调函数重复订阅同一 `type` MUST NOT 被重复注册；unsubscribe MUST 幂等；`on` 与 `onAny` 视为独立订阅，同时命中时 MUST 各收到一次；`throttle` MUST 按订阅者独立生效。

#### Scenario: 重复订阅
- **WHEN** 宿主用同一函数对同一 `type` 连续订阅两次
- **THEN** 该函数 MUST 每次派发只收到一次回调
- **AND** 任一次 unsubscribe 后 MUST 不再收到

#### Scenario: 重复取消
- **WHEN** 宿主对同一订阅连续调用两次 unsubscribe
- **THEN** 系统 MUST NOT 抛错
- **AND** 其它订阅者 MUST 不受影响

### Requirement: 渲染器 `attach` SHALL 每代执行一次并可清理

渲染器 MUST 在每次原生实例建立后调用 attach（默认 attach 与宿主钩子共享同一 `emit`），并在实例替换或卸载时执行 cleanup。

#### Scenario: resize 重建
- **WHEN** 容器尺寸变化触发原生实例重建
- **THEN** 旧代 attach 的 cleanup MUST 在销毁前执行
- **AND** 新代 attach MUST 执行一次，且 `generation` 递增
- **AND** 宿主钩子 MUST NOT 因组件重渲染而重复执行

#### Scenario: attach 抛错
- **WHEN** 默认 attach 或宿主钩子抛出异常
- **THEN** 渲染与 `rendered` 事件 MUST 不受影响
- **AND** 该代事件通道 MUST 保持可用或安全降级，异常 MUST 仅记录日志

#### Scenario: Subscriber 抛错
- **WHEN** 某个订阅回调抛出异常
- **THEN** 其余订阅者 MUST 继续收到该事件
- **AND** 渲染器与被订阅的渲染 MUST 不受影响

### Requirement: 原生实例 SHALL 按代次有效并在替换前销毁

`getNativeInstance()` MUST 返回当前代次的原生实例，并与该代 attach 的 `ctx.native` 为同一对象；`onNativeInstanceChange` MUST 在代次变化时通知。

#### Scenario: 代次内读取
- **WHEN** 宿主在收到事件后立即调用 `getNativeInstance()`
- **THEN** 返回值 MUST 与该事件所属代次的实例一致

#### Scenario: 重建替换
- **WHEN** 原生实例被替换
- **THEN** 旧实例 MUST 被销毁（渲染器未提供 `destroyNative` 时至少释放 DOM 与监听）
- **AND** `onNativeInstanceChange` MUST 派发新的 `generation`

### Requirement: 未启用该能力时行为 SHALL 不变

不订阅事件、不传 `rendererProps` / `rendererHooks` 时，渲染结果 MUST 与变更前一致（本变更声明的行为修复除外：resize 后保持当前 sheet、销毁旧实例）。

#### Scenario: 未订阅
- **WHEN** 宿主未调用 `on` / `onAny`
- **THEN** 系统 MUST NOT 因事件派发产生可见副作用
- **AND** 渲染结果 MUST 与变更前一致

#### Scenario: 服务端渲染
- **WHEN** 组件在无 DOM 环境执行
- **THEN** accessor MUST 可安全调用（返回 `null` 或 no-op），MUST NOT 抛错

### Requirement: ZIP 嵌套预览 SHALL 转发事件并标注路径

内层预览派发的事件 SHALL 经外层转发，并携带 `path` 表示 ZIP 内路径；外层 MUST 保留自己的 `file` / `index` 语义。

#### Scenario: 内层 xlsx 切换 sheet
- **WHEN** 宿主打开 ZIP 并预览其内部的 xlsx，用户切换 sheet
- **THEN** 外层 Hub MUST 派发该事件，`path` MUST 指向 ZIP 内文件路径
- **AND** 宿主 MUST 能区分内层事件与外层文件的事件
