# 渲染器事件与访问接口

预览器内部的第三方库（pdf.js、x-data-spreadsheet、video.js、epub-ts…）各自带状态与事件。本库把它们统一成三层出口，宿主不需要知道渲染器用了哪个库：

| 层 | 用途 | 稳定性 |
|---|---|---|
| 事件 Hub | `on` / `onAny` 订阅任意渲染器事件 | 稳定，跨文件切换与渲染器重建存活 |
| 渲染器桥 | `getState` / `getController` 读取状态、执行命令 | 稳定，按渲染器能力提供 |
| 原生实例 | `getNativeInstance` 直接拿第三方实例 | **不稳定**，重建即失效，无兼容保证 |

事件名不枚举、不冻结。库只约定 `${rendererId}:${name}` 前缀，`preview:` 为库保留前缀；具体事件表见文末参考表（non-contractual）。

## 订阅事件

### 通过组件实例

```ts
// Vue
const preview = ref<PreviewRendererAccessor | null>(null);
onMounted(() => {
  const off = preview.value?.on('xlsx:sheet-change', (event) => {
    console.log(event.payload); // { sheets, sheetName, sheetIndex }
  });
  onBeforeUnmount(() => off?.());
});
```

```tsx
// React
const preview = useRef<PreviewRendererAccessor>(null);
useEffect(() => {
  const off = preview.current?.on('xlsx:sheet-change', (event) => {
    console.log(event.payload);
  });
  return () => off?.();
}, []);
```

```ts
// Angular
@ViewChild(FilePreviewEmbed) preview!: FilePreviewEmbed;
ngAfterViewInit() {
  this.preview.on('xlsx:sheet-change', (event) => console.log(event.payload));
}
```

`onAny` 订阅全部事件，常用于开发期发现事件名或统一埋点：

```ts
preview.value?.onAny((event) => console.log(event.type, event.payload));
```

### 通过模板事件

三端都支持统一的组件事件 `renderer-event`（Angular 输出名为 `rendererEvent`）：

```vue
<FilePreviewEmbed ref="preview" @renderer-event="(e) => console.log(e.type, e.payload)" />
```

```tsx
<FilePreviewEmbed ref={preview} onRendererEvent={(e) => console.log(e.type, e.payload)} />
```

```html
<afp-file-preview-embed (rendererEvent)="onEvent($event)" />
```

未绑定监听时不会产生派发开销。

### replay 与 throttle

- `replay: true`：订阅时同步补发该 `(renderer, type)` 最近一次事件，用于「首屏事件早于宿主订阅」的场景。
- `throttle: 100`：按订阅者独立节流，适合 `timeupdate` 这类高频事件。

```ts
preview.value?.on('xlsx:sheet-change', handler, { replay: true });
```

### 事件信封

```ts
interface RendererEvent<P> {
  renderer: RendererId;   // 'xlsx' | 'pdf' | 'video' | 'zip' …
  type: string;           // 'xlsx:sheet-change'
  source: 'init' | 'user' | 'api' | 'native';
  generation: number;     // 原生实例代次，重建后递增
  file: PreviewFile;
  index: number;
  path?: string[];        // ZIP 嵌套路径
  payload?: P;            // 纯数据，不含原生对象
}
```

`source` 语义：

| 值 | 含义 |
|---|---|
| `init` | 首屏或重建后恢复的初始状态 |
| `user` | 控件内的用户操作 |
| `api` | 宿主通过受控参数或命令触发 |
| `native` | 从第三方库原样透传、无法判定来源 |

`generation` 可用于丢弃迟到事件；库已做代次校验，宿主通常可以忽略。

## 受控参数：rendererProps

按渲染器传入受控参数，不为每个能力新增组件 prop：

```vue
<FilePreviewEmbed
  :files="files"
  :renderer-props="{ xlsx: { activeSheetName: currentSheet } }"
/>
```

```tsx
<FilePreviewEmbed files={files} rendererProps={{ xlsx: { activeSheetName: currentSheet } }} />
```

```html
<afp-file-preview-embed [files]="files" [rendererProps]="{ xlsx: { activeSheetName: currentSheet } }" />
```

`xls` 与 `xlsx` 共用同一个渲染器 id `xlsx`，不需要分别传。

## 命令式控制：getController

```ts
const controller = preview.value?.getController<XlsxController>();
if (controller?.kind === 'xlsx') {
  controller.setActiveSheet('Sheet2');
  const state = controller.getSheetState(); // { sheets, sheetName, sheetIndex }
}
```

控制器按 `kind` 收窄，避免把第三方类型拖进公共 API。首屏就绪前调用不会报错，意图会在挂载后应用一次；同值调用会强制激活并按 `source: 'api'` 派发。

## 原生实例：getNativeInstance

```ts
const spreadsheet = preview.value?.getNativeInstance<Spreadsheet>();
```

只建议在控制器覆盖不到的场景使用：实例会在 resize、换文件、重试时被替换，**不要缓存**。需要感知替换时订阅 `onNativeInstanceChange`：

```ts
preview.value?.onNativeInstanceChange(({ renderer, generation }) => {
  // 重新挂载原生监听
});
```

## 追加事件挂载：rendererHooks

库只内置了原生库确实缺失的事件（如 `xlsx:sheet-change`）。其它事件宿主可以自己接到同一通道：

```ts
const rendererHooks: RendererHooks = {
  xlsx: {
    attach: ({ native, emit, signal }) => {
      const spreadsheet = native as Spreadsheet;
      // x-data-spreadsheet 的选区事件（原生已有）
      spreadsheet.on?.('cell-selected', (_cell, ri, ci) => {
        emit('xlsx:cell-selected', { ri, ci }, 'user');
      });
      signal.addEventListener('abort', () => {
        /* 清理自定义监听 */
      });
    },
  },
};
```

钩子在每次原生实例建立时执行，与内置 attach 共享同一 `emit`；返回的函数会在重建/卸载时调用，`signal` 也会 abort。

## ZIP 嵌套

内层预览的事件会转发到外层 Hub，并带 `path`：

```ts
preview.value?.on('xlsx:sheet-change', (event) => {
  // event.path → ['docs', 'book.xlsx']；外层文件事件为 undefined
});
```

## 三端写法对照

| 能力 | Vue | React | Angular |
|---|---|---|---|
| ref 获取 | `ref` + `useTemplateRef` | `useRef` | `@ViewChild` |
| 订阅 | `preview.on(...)` | `preview.current.on(...)` | `preview.on(...)` |
| 模板事件 | `@renderer-event` | `onRendererEvent` | `(rendererEvent)` |
| 受控参数 | `:renderer-props` | `rendererProps` | `[rendererProps]` |
| 自定义挂载 | `:renderer-hooks` | `rendererHooks` | `[rendererHooks]` |

## 事件参考（non-contractual）

以下事件名与载荷不作为稳定契约，可能随第三方库调整；订阅前建议用 `onAny` 确认实际事件。

| 事件 | 载荷 | 说明 |
|---|---|---|
| `xlsx:sheet-change` | `{ sheets: string[], sheetName: string, sheetIndex: number }` | `.xlsx` / `.xls` 活动 sheet 变化；`source` 区分 init/user/api |

后续渲染器（pdf / pptx / video / epub / cad）按需补充默认 attach；宿主也可以用 `rendererHooks` 自行接入。

## 迁移：从 `@vue-office/excel`

| 旧用法 | 新用法 |
|---|---|
| `:activeSheetName="name"` | `:renderer-props="{ xlsx: { activeSheetName: name } }"` |
| `@sheet-change="onSheetChange"` | `@renderer-event="onEvent"`（过滤 `e.type === 'xlsx:sheet-change'`）或 `preview.on('xlsx:sheet-change', onSheetChange)` |
| `ref.setActiveSheet(name)` | `preview.getController<XlsxController>()?.setActiveSheet(name)` |
| `ref.getSheetState()` | `preview.getState<XlsxSheetState>()` 或控制器的 `getSheetState()` |

## 行为说明

- 不订阅、不传 `rendererProps` / `rendererHooks` 时，渲染结果与旧版本一致；两处修复除外：resize 重建后保持当前 sheet、重建时销毁旧控件实例。
- 组件卸载、切换文件后订阅仍然有效；旧渲染器实例的迟到事件会被丢弃。
- 订阅者抛出的异常会被隔离，不会影响渲染或其它订阅者。
