import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  downloadFileWithFetcher,
  getFileType,
  isInlineResourceUrl,
  normalizeFiles,
  resolveShowClose,
  type Locale,
  type Messages,
  type PreviewFile,
  type PreviewFileInput,
  type RequestHandler,
  type RequestInitFactory,
  type ShouldFetchAsBlob,
  type Theme,
  type CustomRendererEventPayload,
  type EmptyHintMode,
  type FileLoader,
  type PreviewErrorPayload,
  type PreviewRenderedPayload,
  type RendererController,
  type RendererEvent,
  type RendererHooks,
  type RendererProps,
  getRendererId,
} from './fp-core';
import type { CustomRenderer, CustomRendererContext } from './types';
import type { RendererHandle } from './renderers/base.types';
import type { ToolbarGroup } from './renderers/toolbar.types';
import { LocaleService } from './di/locale.service';
import { ThemeService } from './di/theme.service';
import { RequestService, needsBlobUrl } from './di/request.service';
import { PreviewEventsService } from './di/preview-events.service';
import { RendererBridgeService } from './di/renderer-bridge.service';
import { createSystemDarkSignal, resolveTheme } from './di/theme-mode';
import { BUILTIN_RENDERERS } from './renderers/registry';
import type { RendererLoader } from './renderers/lazy';
import { FilePreviewToolbar } from './components/preview/file-preview-toolbar';
import { NavArrows } from './components/preview/nav-arrows';
import { RendererOutlet } from './components/preview/renderer-outlet';
import { UnsupportedRenderer } from './renderers/Unsupported/index';
import { RendererLoading } from './renderers/RendererLoading';

const MAX_ZIP_NESTING_DEPTH = 3;

const DEPRECATED_REQUEST_PROPS = ['requestInit', 'requestHandler', 'shouldFetchAsBlob'] as const;
let deprecatedRequestWarningShown = false;

/** 过渡期提示：旧鉴权参数已废弃，1.8.0 移除。 */
function warnDeprecatedRequestProps(
  used: Partial<Record<(typeof DEPRECATED_REQUEST_PROPS)[number], unknown>>,
): void {
  if (deprecatedRequestWarningShown) return;
  const names = DEPRECATED_REQUEST_PROPS.filter((name) => used[name] !== undefined);
  if (names.length === 0) return;
  deprecatedRequestWarningShown = true;
  console.warn(
    `[file-preview] ${names.map((name) => `\`${name}\``).join('、')} 已废弃，将在 1.8.0 移除；请改用 \`loadFile\`（简单场景可用 \`withHeaders\`）。`,
  );
}

@Component({
  selector: 'FilePreviewContent, afp-file-preview-content',
  standalone: true,
  imports: [FilePreviewToolbar, NavArrows, RendererOutlet, UnsupportedRenderer, RendererLoading],
  providers: [LocaleService, ThemeService, RequestService, PreviewEventsService, RendererBridgeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'afp-block afp-w-full afp-h-full' },
  template: `
    @if (currentFile(); as file) {
      <div
        #rootRef
        [attr.tabindex]="mode() === 'embed' ? 0 : -1"
        [attr.data-theme]="resolvedTheme()"
        class="afp-root afp-relative afp-w-full afp-h-full afp-flex afp-flex-col afp-overflow-hidden afp-outline-none"
      >
        @if (!headless()) {
          <afp-file-preview-toolbar
            [fileName]="file.name"
            [currentIndex]="currentIndex()"
            [totalFiles]="normalizedFiles().length"
            [toolGroups]="toolGroups()"
            [t]="t()"
            [showClose]="showCloseButton()"
            [showDownload]="showDownload()"
            (download)="handleDownload()"
            (close)="close.emit()"
          />
        }

        <div
          #contentRef
          class="afp-isolate afp-flex-1 afp-flex afp-items-center afp-justify-center afp-overflow-auto"
        >
          @if (customRendererCmp()) {
            <afp-renderer-outlet
              [componentType]="customRendererCmp()"
              [inputs]="customInputs()"
              (handleChange)="onRendererHandle($event)"
            />
          } @else if (fileType() === 'zip' && zipNestingDepth() >= maxZipDepth) {
            <afp-unsupported-renderer
              [fileName]="file.name"
              [fileType]="file.type"
              (download)="handleDownload()"
            />
          } @else if (builtinLoader()) {
            @if (resolvedUrl()) {
              <afp-renderer-outlet
                [loader]="builtinLoader()"
                [inputs]="builtinInputs()"
                (handleChange)="onRendererHandle($event)"
              />
            } @else {
              <afp-renderer-loading />
            }
          } @else {
            <afp-unsupported-renderer
              [fileName]="file.name"
              [fileType]="file.type"
              (download)="handleDownload()"
            />
          }
        </div>

        @if (!headless() && showNavigation() && normalizedFiles().length > 1) {
          <afp-nav-arrows
            [container]="contentEl()"
            [hasPrev]="loopNavigation() || currentIndex() > 0"
            [hasNext]="loopNavigation() || currentIndex() < normalizedFiles().length - 1"
            [resetKey]="currentIndex()"
            [t]="t()"
            (prev)="navigatePrevious()"
            (next)="navigateNext()"
          />
        }
      </div>
    }
  `,
})
export class FilePreviewContent {
  files = input.required<PreviewFileInput[]>();
  currentIndex = input(0);
  customRenderers = input<CustomRenderer[]>([]);
  mode = input<'modal' | 'embed'>('modal');
  zipNestingDepth = input(0);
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
  /**
   * 空内容提示策略，默认 'auto'
   * - 'auto'：文本类（text/json）保持原生空白；结构化类型（xlsx/pptx）显示空提示
   * - 'always'：全部显示空提示，文案取 `messages['file.empty']`
   * - 'never'：一律保持空白
   */
  emptyHint = input<EmptyHintMode>('auto');
  /** 按渲染器传入的受控参数，如 `{ xlsx: { activeSheetName: 'Sheet2' } }` */
  rendererProps = input<RendererProps | undefined>(undefined);
  /** 按渲染器追加事件挂载逻辑 */
  rendererHooks = input<RendererHooks | undefined>(undefined);

  navigate = output<number>();
  close = output<void>();
  customEvent = output<CustomRendererEventPayload>();
  /** 加载/渲染失败事件：每次加载最多触发一次，payload 已补全 file/index/stage */
  error = output<PreviewErrorPayload>();
  /** 首屏内容可交互事件：每次加载最多触发一次，payload 含 file/index/fileType/耗时 */
  rendered = output<PreviewRenderedPayload>();
  /** 渲染器事件出口（事件名约定 `${rendererId}:${name}`） */
  rendererEvent = output<RendererEvent>();

  protected readonly maxZipDepth = MAX_ZIP_NESTING_DEPTH;

  private readonly localeService = inject(LocaleService);
  private readonly themeService = inject(ThemeService);
  private readonly requestService = inject(RequestService);
  private readonly events = inject(PreviewEventsService);
  private readonly rendererBridge = inject(RendererBridgeService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly root = viewChild<ElementRef<HTMLDivElement>>('rootRef');
  private readonly content = viewChild<ElementRef<HTMLDivElement>>('contentRef');

  private readonly system = createSystemDarkSignal();
  readonly resolvedUrl = signal('');
  /** 取数得到 object URL 时的释放钩子；`{ url }` 直链场景为 null */
  private createdRevoke: (() => void) | null = null;
  /** loadFile 取数取消句柄：切换文件 / 卸载时中断 */
  private resolveController: AbortController | null = null;
  /** 取数代次：切换文件后旧请求的结果 / 错误必须丢弃 */
  private resolvedUrlToken = 0;
  private unsubscribeToolbar: (() => void) | null = null;
  readonly rendererToolbarGroups = signal<ToolbarGroup[]>([]);

  readonly normalizedFiles = computed(() => normalizeFiles(this.files()));
  readonly currentFile = computed(() => this.normalizedFiles()[this.currentIndex()] as PreviewFile | undefined);
  /** 一次加载的稳定标识：index + 原始 URL（避免 files 数组身份变化导致去重被反复重置） */
  private readonly loadKey = computed(
    () => `${this.currentIndex()}|${this.currentFile()?.url ?? ''}`,
  );
  readonly fileType = computed(() => {
    const file = this.currentFile();
    return file ? getFileType(file) : 'unsupported';
  });
  readonly t = computed(() => this.localeService.t());
  readonly resolvedTheme = computed(() => resolveTheme(this.theme(), this.system.systemDark()));
  readonly showCloseButton = computed(() => resolveShowClose(this.mode(), this.showClose()));
  readonly contentEl = computed(() => this.content()?.nativeElement ?? null);

  readonly customRenderer = computed(() => {
    const file = this.currentFile();
    if (!file) return null;
    return this.customRenderers().find((r) => r.test(file)) ?? null;
  });

  readonly customCtx = computed<CustomRendererContext>(() => ({
    emit: (name, payload) => {
      const file = this.currentFile();
      if (!file) return;
      this.customEvent.emit({ name, payload, file });
    },
    t: this.t(),
    theme: this.resolvedTheme(),
    locale: this.locale() ?? 'en-US',
    registerBridge: (spec) => this.rendererBridge.createBridge(spec),
  }));

  readonly customRendererCmp = computed(() => {
    const renderer = this.customRenderer();
    const file = this.currentFile();
    if (!renderer || !file) return null;
    return renderer.render(file, this.customCtx());
  });

  readonly customInputs = computed(() => ({
    file: this.currentFile(),
    ctx: this.customCtx(),
  }));

  readonly builtinConfig = computed(() => {
    const type = this.fileType();
    return (
      BUILTIN_RENDERERS.find((r) => r.fileType === type) ??
      (type === 'xls' ? BUILTIN_RENDERERS.find((r) => r.fileType === 'xlsx') : null) ??
      null
    );
  });

  readonly builtinLoader = computed<RendererLoader | null>(() => this.builtinConfig()?.loader ?? null);

  readonly builtinInputs = computed(() => {
    const config = this.builtinConfig();
    const file = this.currentFile();
    if (!config || !file) return {};
    const base = config.getProps({
      resolvedUrl: this.resolvedUrl(),
      zipNestingDepth: this.zipNestingDepth(),
      currentFile: file,
      emptyHint: this.emptyHint(),
    });
    // 宿主受控参数按渲染器合并；xls 与 xlsx 共用同一个渲染器 id
    const extra = this.rendererProps()?.[getRendererId(this.fileType())];
    return extra ? { ...base, ...extra } : base;
  });

  readonly toolGroups = computed(() => {
    const custom = this.customRenderer();
    const file = this.currentFile();
    if (custom && file) {
      return custom.getToolbarGroups?.(file, this.customCtx()) ?? [];
    }
    return this.rendererToolbarGroups();
  });

  constructor() {
    // 渲染器事件桥：宿主上下文惰性读取，Hub 随文件/索引变化刷新
    this.rendererBridge.configure({
      getFile: () => this.currentFile() ?? null,
      getHooks: () => this.rendererHooks(),
    });
    effect(() => {
      this.rendererBridge.configureContext(this.currentFile() ?? null, this.currentIndex());
    });
    this.rendererBridge.onAny((event) => this.rendererEvent.emit(event));
    this.destroyRef.onDestroy(() => this.rendererBridge.dispose());

    // 事件通道：先注册派发出口与上下文（effect 异步调度，需早于请求/渲染失败路径）
    this.events.setListener((payload) => this.error.emit(payload));
    this.events.setRenderedListener((payload) => this.rendered.emit(payload));

    effect(() => {
      const file = this.currentFile();
      this.events.configure({
        file,
        index: this.currentIndex(),
        urls: [file?.url ?? '', this.resolvedUrl()].filter(Boolean),
      });
    });
    effect(() => {
      // 切换文件或换 URL 即进入新代次；按稳定字段监听，避免父级重建数组时反复重置
      // 注意不监听 resolvedUrl：'' → blob URL 属于同一次加载，不应重置去重
      void this.loadKey();
      this.events.reset();
    });

    effect(() => {
      this.localeService.configure(this.locale(), this.messages());
    });
    effect(() => {
      this.themeService.setTheme(this.resolvedTheme());
    });
    effect(() => {
      this.system.bind(this.theme());
    });
    effect(() => {
      this.requestService.configure({
        loadFile: this.loadFile(),
        requestInit: this.requestInit(),
        requestHandler: this.requestHandler(),
        shouldFetchAsBlob: this.shouldFetchAsBlob(),
      });
      warnDeprecatedRequestProps({
        requestInit: this.requestInit(),
        requestHandler: this.requestHandler(),
        shouldFetchAsBlob: this.shouldFetchAsBlob(),
      });
    });
    effect(() => {
      const file = this.currentFile();
      const useLoader = this.useLoader();
      const need = useLoader || needsBlobUrl(file, this.requestService.shouldFetchAsBlob());
      void this.refreshResolvedUrl(file, need, useLoader);
    });

    this.destroyRef.onDestroy(() => {
      this.cleanupSubscription();
      this.resolveController?.abort();
      this.resolveController = null;
      this.revokeBlob();
      this.events.setListener(null);
      this.events.setRenderedListener(null);
    });

    effect((onCleanup) => {
      const mode = this.mode();
      const rootEl = this.root()?.nativeElement;
      const handler = this.handleKeyDown;
      if (mode === 'modal') {
        window.addEventListener('keydown', handler);
        onCleanup(() => window.removeEventListener('keydown', handler));
      } else if (rootEl) {
        rootEl.addEventListener('keydown', handler);
        onCleanup(() => rootEl.removeEventListener('keydown', handler));
      }
    });
  }

  // ── 宿主可见的渲染器访问接口（配合 @ViewChild 使用）──
  on = <P = unknown>(
    type: string,
    callback: (event: RendererEvent<P>) => void,
    options?: { replay?: boolean; throttle?: number },
  ): (() => void) => this.rendererBridge.on(type, callback, options);

  onAny = <P = unknown>(
    callback: (event: RendererEvent<P>) => void,
    options?: { replay?: boolean; throttle?: number },
  ): (() => void) => this.rendererBridge.onAny(callback, options);

  getRendererId = () => this.rendererBridge.getRendererId();

  getState = <T = unknown>(): Readonly<T> | null => this.rendererBridge.getState<T>();

  getNativeInstance = <T = unknown>(): T | null => this.rendererBridge.getNativeInstance<T>();

  onNativeInstanceChange = (
    callback: (change: { renderer: string; generation: number }) => void,
  ): (() => void) =>
    this.rendererBridge.onNativeInstanceChange(
      callback as Parameters<RendererBridgeService['onNativeInstanceChange']>[0],
    );

  getController = <T extends RendererController = RendererController>(): T | null =>
    this.rendererBridge.getController<T>();

  onRendererHandle(handle: RendererHandle | null): void {
    this.cleanupSubscription();
    if (!handle) {
      this.rendererToolbarGroups.set([]);
      return;
    }
    this.rendererToolbarGroups.set(handle.getToolbarGroups?.() ?? []);
    if (handle.onToolbarChange) {
      this.unsubscribeToolbar = handle.onToolbarChange(() => {
        this.rendererToolbarGroups.set(handle.getToolbarGroups?.() ?? []);
      });
    }
  }

  async handleDownload(): Promise<void> {
    const file = this.currentFile();
    if (!file) return;
    const custom = this.onDownload();
    if (custom) {
      await custom(file);
      return;
    }
    // 与 useLoader 保持一致：本地文件 / inline URL / 不支持类型不走 loadFile
    const canUseLoader = !!this.loadFile()
      && !file.file
      && !isInlineResourceUrl(file.url)
      && this.fileType() !== 'unsupported';
    // resolvedUrl 回退成原始 URL 说明上次解析失败，此时不能直接下载原始 URL（混合内容 / 跨域）
    const reusableUrl = canUseLoader && this.resolvedUrl() && this.resolvedUrl() !== file.url
      ? this.resolvedUrl()
      : '';
    let tempRevoke: (() => void) | null = null;
    try {
      let downloadUrl = reusableUrl;
      if (!downloadUrl && canUseLoader) {
        // 未解析或上次解析失败：重新走 loadFile（宿主代理 / 鉴权逻辑）
        const resolved = await this.requestService.resolveWithLoader(
          file,
          new AbortController().signal,
        );
        downloadUrl = resolved.url;
        tempRevoke = resolved.revoke;
      }
      await downloadFileWithFetcher(
        downloadUrl || this.resolvedUrl() || file.url,
        file.name,
        this.requestService.downloadFetcher(),
      );
    } catch (err) {
      console.error('[file-preview] download failed:', err);
    } finally {
      tempRevoke?.();
    }
  }

  navigatePrevious(): void {
    const total = this.normalizedFiles().length;
    if (total <= 1) return;
    if (this.currentIndex() > 0) {
      this.navigate.emit(this.currentIndex() - 1);
    } else if (this.loopNavigation()) {
      this.navigate.emit(total - 1);
    }
  }

  navigateNext(): void {
    const total = this.normalizedFiles().length;
    if (total <= 1) return;
    if (this.currentIndex() < total - 1) {
      this.navigate.emit(this.currentIndex() + 1);
    } else if (this.loopNavigation()) {
      this.navigate.emit(0);
    }
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.mode() === 'modal') {
      this.close.emit();
    } else if (e.key === 'ArrowLeft') {
      this.navigatePrevious();
    } else if (e.key === 'ArrowRight') {
      this.navigateNext();
    } else if (
      e.key === 'Home' &&
      this.normalizedFiles().length > 0 &&
      this.currentIndex() !== 0
    ) {
      this.navigate.emit(0);
    } else if (
      e.key === 'End' &&
      this.normalizedFiles().length > 0 &&
      this.currentIndex() !== this.normalizedFiles().length - 1
    ) {
      this.navigate.emit(this.normalizedFiles().length - 1);
    }
  };

  private cleanupSubscription(): void {
    this.unsubscribeToolbar?.();
    this.unsubscribeToolbar = null;
  }

  /** 是否走 loadFile：本地文件 / 已解析 URL / 不支持的预览类型不触发取数 */
  private readonly useLoader = computed(() => {
    const file = this.currentFile();
    return !!(
      this.loadFile() &&
      file &&
      !file.file &&
      !isInlineResourceUrl(file.url) &&
      this.fileType() !== 'unsupported'
    );
  });

  private revokeBlob(): void {
    if (this.createdRevoke) {
      this.createdRevoke();
      this.createdRevoke = null;
    }
  }

  private async refreshResolvedUrl(
    file: PreviewFile | undefined,
    need: boolean,
    useLoader = false,
  ): Promise<void> {
    const token = ++this.resolvedUrlToken;
    this.resolveController?.abort();
    this.resolveController = null;
    if (!file) {
      this.revokeBlob();
      this.resolvedUrl.set('');
      return;
    }
    if (!need) {
      this.revokeBlob();
      this.resolvedUrl.set(file.url);
      return;
    }
    const controller = new AbortController();
    this.resolveController = controller;
    this.resolvedUrl.set('');
    try {
      const resolved = useLoader
        ? await this.requestService.resolveWithLoader(file, controller.signal)
        : await this.requestService.resolveBlobUrl(file.url).then((url) => ({
            url,
            revoke: () => URL.revokeObjectURL(url),
          }));
      // 迟到结果：文件已切换，直接释放，不能覆盖当前文件
      if (token !== this.resolvedUrlToken) {
        resolved.revoke?.();
        return;
      }
      this.revokeBlob();
      this.createdRevoke = resolved.revoke;
      this.resolvedUrl.set(resolved.url);
    } catch (err) {
      // 迟到 / 已取消：不能归到当前文件头上
      if (token !== this.resolvedUrlToken || controller.signal.aborted) return;
      console.error('[file-preview] resolve file source failed:', err);
      this.events.report(err, 'request');
      this.resolvedUrl.set(file.url);
    }
  }
}
