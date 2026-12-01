import { ChangeDetectionStrategy, Component, computed, effect, input, output, viewChild } from '@angular/core';
import type {
  CustomRendererEventPayload,
  EmptyHintMode,
  FileLoader,
  Locale,
  Messages,
  PreviewErrorPayload,
  PreviewRenderedPayload,
  PreviewFile,
  PreviewFileInput,
  RequestHandler,
  RequestInitFactory,
  ShouldFetchAsBlob,
  Theme,
  RendererController,
  RendererEvent,
  RendererHooks,
  RendererProps,
} from './fp-core';
import type { CustomRenderer } from './types';
import { FilePreviewContent } from './file-preview-content';
import { createSystemDarkSignal, resolveTheme } from './di/theme-mode';

@Component({
  selector: 'FilePreviewEmbed, afp-file-preview-embed',
  standalone: true,
  imports: [FilePreviewContent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'afp-block afp-w-full afp-h-full' },
  template: `
    <div
      class="afp-root"
      [attr.data-theme]="resolvedTheme()"
      [style.width]="widthCss()"
      [style.height]="heightCss()"
    >
      <div class="afp-relative afp-w-full afp-h-full afp-overflow-hidden afp-bg-surface-overlay">
        <FilePreviewContent
          #content
          mode="embed"
          [files]="files()"
          [currentIndex]="currentIndex()"
          [customRenderers]="customRenderers()"
          [locale]="locale()"
          [messages]="messages()"
          [headless]="headless()"
          [theme]="theme()"
          [loadFile]="loadFile()"
          [requestInit]="requestInit()"
          [requestHandler]="requestHandler()"
          [shouldFetchAsBlob]="shouldFetchAsBlob()"
          [onDownload]="onDownload()"
          [showClose]="showClose()"
          [showDownload]="showDownload()"
          [showNavigation]="showNavigation()"
          [loopNavigation]="loopNavigation()"
          [emptyHint]="emptyHint()"
          [rendererProps]="rendererProps()"
          [rendererHooks]="rendererHooks()"
          (close)="close.emit()"
          (navigate)="navigate.emit($event)"
          (customEvent)="customEvent.emit($event)"
          (error)="error.emit($event)"
          (rendered)="rendered.emit($event)"
          (rendererEvent)="rendererEvent.emit($event)"
        />
      </div>
    </div>
  `,
})
export class FilePreviewEmbed {
  files = input.required<PreviewFileInput[]>();
  currentIndex = input(0);
  customRenderers = input<CustomRenderer[]>([]);
  width = input<number | string>('100%');
  height = input<number | string>('100%');
  locale = input<Locale | undefined>(undefined);
  messages = input<Partial<Record<Locale, Partial<Messages>>> | undefined>(undefined);
  headless = input(false);
  theme = input<Theme>('dark');
  /** 统一取数入口：鉴权 / 签名场景下由宿主决定文件怎么取 */
  loadFile = input<FileLoader | undefined>(undefined);
  /** @deprecated 将在 1.8.0 移除；请改用 `loadFile` */
  requestInit = input<RequestInitFactory | undefined>(undefined);
  /** @deprecated 将在 1.8.0 移除；请改用 `loadFile` */
  requestHandler = input<RequestHandler | undefined>(undefined);
  /** @deprecated 将在 1.8.0 移除；请改用 `loadFile` */
  shouldFetchAsBlob = input<ShouldFetchAsBlob | undefined>(undefined);
  onDownload = input<((file: PreviewFile) => void | Promise<void>) | undefined>(undefined);
  showClose = input<boolean | undefined>(undefined);
  showDownload = input(true);
  showNavigation = input(true);
  loopNavigation = input(false);
  /** 空内容提示策略，默认 'auto'（文本类空白、结构化类型提示） */
  emptyHint = input<EmptyHintMode>('auto');
  /** 按渲染器传入的受控参数，如 `{ xlsx: { activeSheetName: 'Sheet2' } }` */
  rendererProps = input<RendererProps | undefined>(undefined);
  /** 按渲染器追加事件挂载逻辑 */
  rendererHooks = input<RendererHooks | undefined>(undefined);

  navigate = output<number>();
  customEvent = output<CustomRendererEventPayload>();
  close = output<void>();
  /** 加载/渲染失败事件：每次加载最多触发一次，payload 已补全 file/index/stage */
  error = output<PreviewErrorPayload>();
  /** 首屏内容可交互事件：每次加载最多触发一次 */
  rendered = output<PreviewRenderedPayload>();
  /** 渲染器事件出口（事件名约定 `${rendererId}:${name}`） */
  rendererEvent = output<RendererEvent>();

  private readonly content = viewChild(FilePreviewContent);

  private readonly system = createSystemDarkSignal();
  readonly resolvedTheme = computed(() => resolveTheme(this.theme(), this.system.systemDark()));
  readonly widthCss = computed(() => {
    const w = this.width();
    return typeof w === 'number' ? `${w}px` : w;
  });
  readonly heightCss = computed(() => {
    const h = this.height();
    return typeof h === 'number' ? `${h}px` : h;
  });

  constructor() {
    effect(() => this.system.bind(this.theme()));
  }

  // ── 渲染器访问接口：转发给内部 Content，供宿主 @ViewChild 使用 ──
  on = <P = unknown>(type: string, callback: (event: RendererEvent<P>) => void, options?: { replay?: boolean; throttle?: number }) =>
    this.content()?.on(type, callback, options) ?? (() => {});

  onAny = <P = unknown>(callback: (event: RendererEvent<P>) => void, options?: { replay?: boolean; throttle?: number }) =>
    this.content()?.onAny(callback, options) ?? (() => {});

  getRendererId = () => this.content()?.getRendererId() ?? null;

  getState = <T = unknown>(): Readonly<T> | null => this.content()?.getState<T>() ?? null;

  getNativeInstance = <T = unknown>(): T | null => this.content()?.getNativeInstance<T>() ?? null;

  onNativeInstanceChange = (callback: (change: { renderer: string; generation: number }) => void) =>
    this.content()?.onNativeInstanceChange(callback) ?? (() => {});

  getController = <T extends RendererController = RendererController>(): T | null =>
    this.content()?.getController<T>() ?? null;
}
