# xlsx-sheet-navigation Specification

## Purpose

定义电子表格渲染器（`xlsx` / `xls`）的活动 sheet 能力：状态读取、切换事件、受控参数与命令式切换、重建后保持当前 sheet，以及重建/卸载时销毁旧控件实例。

## Requirements

### Requirement: 工作簿 sheet 状态 SHALL 可读

电子表格渲染器 MUST 通过 bridge 暴露当前状态：`{ sheets: string[], sheetName: string, sheetIndex: number }`。`sheets` MUST 按工作簿原始顺序、为只读快照；`sheetIndex` MUST 与 `sheets` 下标一致。

#### Scenario: 首屏读取
- **WHEN** 首屏渲染完成
- **THEN** `getState()` MUST 返回完整的 sheet 列表与当前 sheet
- **AND** `sheetIndex` MUST 指向第一个 sheet（除非受控参数指定了其它 sheet）

#### Scenario: 空工作簿兜底
- **WHEN** 文件为空或无法解析出任何 sheet
- **THEN** 系统 MUST 使用兜底单 sheet 并照常对外派发状态
- **AND** MUST NOT 抛错

### Requirement: 用户切换 sheet SHALL 派发事件

用户在底部标签切换 sheet 时，系统 MUST 派发 `xlsx:sheet-change`，载荷包含 `{ sheetName, sheetIndex, sheets }`，`source` 为 `user`。

#### Scenario: 用户点击标签
- **WHEN** 用户点击底部任意 sheet 标签
- **THEN** MUST 派发一次 `xlsx:sheet-change`，`source: 'user'`
- **AND** `getState()` MUST 立即返回新状态

#### Scenario: 重复点击当前标签
- **WHEN** 用户点击已激活的 sheet 标签
- **THEN** MUST NOT 派发事件

### Requirement: 首屏 SHALL 在 rendered 之后派发初始状态一次

初始 `xlsx:sheet-change` MUST 在 `rendered` 事件之后派发，`source` 为 `init`，且每次加载最多一次。

#### Scenario: 正常首屏
- **WHEN** 电子表格渲染完成并派发 `rendered`
- **THEN** MUST 随后派发一次 `xlsx:sheet-change`，`source: 'init'`

#### Scenario: 宿主订阅较晚
- **WHEN** 宿主在初始事件之后才订阅，且使用 `{ replay: true }`
- **THEN** MUST 立即收到该初始事件

### Requirement: 受控参数 SHALL 切换活动 sheet

`rendererProps.xlsx.activeSheetName` 与 `activeSheetIndex` MUST 受控切换活动 sheet；`activeSheetName` 优先于 `activeSheetIndex`；名字不存在时 MUST 忽略该次切换（不回退、不报错）。

#### Scenario: 受控切换
- **WHEN** 宿主将 `activeSheetName` 从 `Sheet1` 改为 `Sheet2`
- **THEN** 渲染器 MUST 切换到 `Sheet2` 并派发一次 `xlsx:sheet-change`，`source: 'api'`

#### Scenario: 名字不存在
- **WHEN** 宿主传入不存在的 `activeSheetName`
- **THEN** MUST 保持当前 sheet，MUST NOT 抛错
- **AND** MUST NOT 派发事件

#### Scenario: 与当前值相同
- **WHEN** 宿主传入与当前 sheet 相同的 `activeSheetName`
- **THEN** MUST NOT 重复派发事件

### Requirement: 命令式切换 SHALL 可用

`getController<XlsxController>()` MUST 提供 `setActiveSheet` / `setActiveSheetIndex` / `getSheetState`；即使目标 sheet 与当前相同，也 MUST 强制激活并派发 `source: 'api'` 的事件。

#### Scenario: 渲染完成前调用
- **WHEN** 宿主在首屏渲染完成前调用 `setActiveSheet`
- **THEN** MUST NOT 抛错
- **AND** 该意图 MUST 在控件就绪后应用一次

#### Scenario: 同值强制激活
- **WHEN** 宿主对当前 sheet 再次调用 `setActiveSheet`
- **THEN** MUST 重新激活该 sheet
- **AND** MUST 派发一次 `source: 'api'` 的事件

### Requirement: 重建后 SHALL 保持当前 sheet

容器尺寸变化、窗口缩放导致控件重建后，MUST 恢复重建前的活动 sheet，MUST NOT 回退到第一个 sheet。

#### Scenario: resize 重建
- **WHEN** 用户已切换到 `Sheet3`，随后容器尺寸变化触发重建
- **THEN** 重建后 MUST 停留在 `Sheet3`
- **AND** MUST 派发一次 `source: 'init'` 的事件

#### Scenario: 重建期间的事件
- **WHEN** 重建过程中产生旧实例事件
- **THEN** 旧代事件 MUST 被丢弃，宿主 MUST NOT 收到重复或倒退的状态

### Requirement: 切换文件 SHALL 回到新文件第一个 sheet 并重新派发

切换到另一个电子表格文件时，MUST 重置为受控参数指定的 sheet 或新文件的第一个 sheet，并重新派发一次初始事件。

#### Scenario: 换文件
- **WHEN** 当前停留在 `Sheet3`，宿主切换到另一个 xlsx
- **THEN** 新文件 MUST 从第 1 个 sheet（或 `activeSheetName` 指定项）开始
- **AND** MUST 派发一次 `source: 'init'` 的事件，`file` / `index` 为新文件

### Requirement: xls SHALL 与 xlsx 行为一致

`.xls`（BIFF）文件 MUST 复用同一渲染器与同一套 sheet 能力；`renderer` 字段 MUST 为 `xlsx`。

#### Scenario: xls 多 sheet
- **WHEN** 打开多 sheet 的 `.xls` 并切换标签
- **THEN** 事件、状态、受控与命令行为 MUST 与 `.xlsx` 完全一致

### Requirement: 重建与卸载 SHALL 销毁旧控件实例

控件实例在替换或卸载时 MUST 被销毁（释放 DOM、事件监听与内部状态），MUST NOT 累积。

#### Scenario: 连续 resize
- **WHEN** 容器连续多次改变尺寸
- **THEN** 系统 MUST NOT 累积未销毁的控件实例
- **AND** 事件订阅数量 MUST 保持稳定（不随重建增长）

### Requirement: 相同状态 SHALL 不重复派发

除命令式同值强制激活外，相同 `(sheetName, sheetIndex)` 状态 MUST NOT 重复派发事件。

#### Scenario: 控件内部无变化
- **WHEN** 控件重建后恢复到相同 sheet
- **THEN** MUST 按代次派发一次 `source: 'init'` 事件
- **AND** 同一代次内重复的状态设置 MUST NOT 再次派发
