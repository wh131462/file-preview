import {
  PreviewError,
  translateError,
  buildSheetState,
  createNoopRendererBridge,
  getSheetNames,
  resolveSheetIndex,
  type EmptyHintMode,
  type NamedSheet,
  type RendererBridge,
  type RendererBridgeSpec,
  type RendererEventSource,
  type XlsxController,
  type XlsxSheetState,
} from '../../fp-core';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import ExcelJS from 'exceljs';
import Spreadsheet from 'x-data-spreadsheet';
import {
  convertLegacyXlsToSpreadsheetData,
  convertWorkbookToSpreadsheetData,
  getSpreadsheetRowCount,
  isLegacyXls,
  normalizeExcelBuffer,
  parseLegacyXls,
  type XSheetData,
} from '../../fp-core';
import { LocaleService, getFallbackTranslator } from '../../di/locale.service';
import { RequestService } from '../../di/request.service';
import { PreviewEventsService } from '../../di/preview-events.service';
import { RendererBridgeService } from '../../di/renderer-bridge.service';
import { RendererError } from '../RendererError';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';

async function loadXlsxWorkbook(data: Uint8Array): Promise<ExcelJS.Workbook> {
  try {
    return await new ExcelJS.Workbook().xlsx.load(data.slice().buffer as ArrayBuffer);
  } catch (error) {
    if (error instanceof TypeError && /sheets/i.test(error.message)) {
      throw new PreviewError('xlsx.invalid_format');
    }
    throw error;
  }
}

/**
 * x-data-spreadsheet 未公开活动 sheet API，切换只能通过底部栏完成。
 * 内部结构集中声明，避免把私有字段散落到业务逻辑里。
 */
interface SpreadsheetBottombar {
  swapFunc: (index: number) => void;
  clickSwap2: (item: unknown) => void;
  items: unknown[];
}

interface SpreadsheetInternals {
  bottombar: SpreadsheetBottombar | null;
}

@Component({
  selector: 'afp-xlsx-renderer',
  standalone: true,
  imports: [RendererError],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'afp-block afp-w-full afp-h-full' },
  template: `
    <div class="afp-relative afp-flex afp-flex-col afp-items-center afp-w-full afp-h-full">
      @if (loading()) {
        <div
          class="afp-renderer-overlay afp-renderer-loading"
        >
          <div class="afp-renderer-loading-content">
            <div class="afp-renderer-spinner"></div>
            <p class="afp-renderer-loading-text">{{ t('xlsx.loading') }}</p>
          </div>
        </div>
      }

      @if (error() && !loading()) {
        <div class="afp-renderer-overlay">
          <afp-renderer-error
            [message]="t('xlsx.load_failed')"
            [detail]="error()!"
          />
        </div>
      }

      @if (!error()) {
        <div
          #containerRef
          class="xlsx-spreadsheet-container afp-w-full afp-h-full"
          [style.opacity]="loading() ? 0 : 1"
        ></div>
      }
    </div>
  `,
})
export class XlsxRenderer implements RendererHandle {
  url = input.required<string>();
  /** 保留通用预览参数；空 Excel 始终展示默认工作簿。 */
  emptyHint = input<EmptyHintMode | undefined>(undefined);
  /** 受控的当前 sheet 名（优先于 activeSheetIndex） */
  activeSheetName = input<string | undefined>(undefined);
  /** 受控的当前 sheet 下标 */
  activeSheetIndex = input<number | undefined>(undefined);

  private readonly locale = inject(LocaleService, { optional: true });
  private readonly request = inject(RequestService, { optional: true });
  private readonly events = inject(PreviewEventsService, { optional: true });
  private readonly rendererBridge = inject(RendererBridgeService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  protected readonly t = this.locale?.translate ?? getFallbackTranslator();

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

  private readonly containerRef = viewChild<ElementRef<HTMLDivElement>>('containerRef');
  private sheetData: XSheetData[] | null = null;
  private spreadsheet: Spreadsheet | null = null;
  private sheetList: NamedSheet[] = [];
  private sheetState: XlsxSheetState = { sheets: [], sheetName: '', sheetIndex: 0 };
  private pendingTarget: { name?: string; index?: number } | null = null;
  private preservedSheetName: string | null = null;
  private nextSwapSource: RendererEventSource | null = null;
  private applyingFromApi = false;
  private forceEmitOnNextSwap = false;
  private silentSwapOnce = false;
  private emittedInitGeneration = -1;
  private rowLen = 100;
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimeout: number | null = null;
  private lastDimensions = { width: 0, height: 0 };
  private urlWatchReady = false;
  private bridge!: RendererBridge<XlsxSheetState>;

  private readonly controller: XlsxController = {
    kind: 'xlsx',
    setActiveSheet: (sheetName) => this.applyTarget({ name: sheetName }, 'api', true),
    setActiveSheetIndex: (index) => this.applyTarget({ index }, 'api', true),
    getSheetState: () => this.stateSnapshot(),
  };

  constructor() {
    const spec: RendererBridgeSpec<XlsxSheetState> = {
      id: 'xlsx',
      getState: () => this.stateSnapshot(),
      attach: (ctx) => {
        const bottombar = this.getInternals()?.bottombar;
        if (!bottombar) return;
        const original = bottombar.swapFunc;
        const wrapped = (index: number) => {
          original(index);
          this.handleSwap(index);
        };
        bottombar.swapFunc = wrapped;
        const restore = () => {
          if (bottombar.swapFunc === wrapped) bottombar.swapFunc = original;
        };
        ctx.signal.addEventListener('abort', restore);
        return () => {
          ctx.signal.removeEventListener('abort', restore);
          restore();
        };
      },
      destroyNative: () => {
        const el = this.containerRef()?.nativeElement;
        if (el) el.innerHTML = '';
        this.spreadsheet = null;
      },
      getController: () => this.controller,
    };
    this.bridge = this.rendererBridge
      ? this.rendererBridge.createBridge(spec)
      : createNoopRendererBridge(spec);

    afterNextRender(() => {
      const el = this.containerRef()?.nativeElement;
      if (!el) return;

      let isInitialRender = true;

      this.resizeObserver = new ResizeObserver(() => {
        if (isInitialRender) {
          isInitialRender = false;
          this.lastDimensions = this.calculateDimensions();
          return;
        }

        const newDimensions = this.calculateDimensions();
        const widthDiff = Math.abs(this.lastDimensions.width - newDimensions.width);
        const heightDiff = Math.abs(this.lastDimensions.height - newDimensions.height);

        if (widthDiff < 10 && heightDiff < 10) return;

        this.lastDimensions = newDimensions;

        if (this.resizeTimeout !== null) clearTimeout(this.resizeTimeout);

        this.resizeTimeout = window.setTimeout(() => {
          if (this.sheetData) this.mountSpreadsheet({ initial: false, preserveSheet: true });
        }, 500);
      });

      this.resizeObserver.observe(el);
      this.urlWatchReady = true;

      window.setTimeout(() => {
        requestAnimationFrame(() => void this.loadExcel());
      }, 100);
    });

    this.destroyRef.onDestroy(() => {
      if (this.resizeObserver) this.resizeObserver.disconnect();
      if (this.resizeTimeout !== null) clearTimeout(this.resizeTimeout);
      this.bridge.dispose();
      this.sheetData = null;
      this.spreadsheet = null;
      const el = this.containerRef()?.nativeElement;
      if (el) el.innerHTML = '';
      this.rowLen = 100;
    });

    effect(() => {
      const newUrl = this.url();
      if (!this.urlWatchReady) return;
      if (newUrl) {
        untracked(() => {
          void this.loadExcel();
        });
      }
    });

    // 受控 sheet：值变化时切换；同值不重复派发
    effect(() => {
      const name = this.activeSheetName();
      const index = this.activeSheetIndex();
      untracked(() => {
        if (typeof name === 'string' && name) {
          this.applyTarget({ name }, 'api');
          return;
        }
        if (typeof index === 'number') {
          this.applyTarget({ index }, 'api');
        }
      });
    });
  }

  getToolbarGroups = (): ToolbarGroup[] => [];

  private stateSnapshot(): XlsxSheetState {
    return { ...this.sheetState, sheets: [...this.sheetState.sheets] };
  }

  private getInternals(): SpreadsheetInternals | null {
    return this.spreadsheet as unknown as SpreadsheetInternals | null;
  }

  private setSheetIndex(index: number): boolean {
    const next = buildSheetState(this.sheetList, index);
    const previous = this.sheetState;
    const changed =
      next.sheetIndex !== previous.sheetIndex || next.sheetName !== previous.sheetName;
    this.sheetState = next;
    return changed;
  }

  private emitSheetChange(source: RendererEventSource): void {
    this.bridge.emit('xlsx:sheet-change', this.stateSnapshot(), source);
  }

  /** 底部标签切换（用户点击或程序触发的 clickSwap2）统一走这里 */
  private handleSwap(index: number): void {
    const changed = this.setSheetIndex(index);
    const source: RendererEventSource =
      this.nextSwapSource ?? (this.applyingFromApi ? 'api' : 'user');
    const force = this.forceEmitOnNextSwap;
    const silent = this.silentSwapOnce;
    this.nextSwapSource = null;
    this.forceEmitOnNextSwap = false;
    this.silentSwapOnce = false;
    if (silent) return;
    if (!changed && !force) return;
    this.emitSheetChange(source);
  }

  /** 每代只派发一次初始状态（首屏在 rendered 之后调用） */
  private emitInitialOnce(): void {
    const generation = this.bridge.getGeneration();
    if (this.emittedInitGeneration === generation) return;
    this.emittedInitGeneration = generation;
    this.emitSheetChange('init');
  }

  private activateSheet(
    index: number,
    source: RendererEventSource,
    options: { force?: boolean; silent?: boolean } = {},
  ): boolean {
    const bottombar = this.getInternals()?.bottombar;
    if (!bottombar) return false;
    if (index < 0 || index >= bottombar.items.length) return false;

    this.nextSwapSource = source;
    this.forceEmitOnNextSwap = Boolean(options.force);
    this.silentSwapOnce = Boolean(options.silent);
    this.applyingFromApi = source === 'api';
    try {
      bottombar.clickSwap2(bottombar.items[index]);
    } finally {
      this.applyingFromApi = false;
      this.nextSwapSource = null;
      this.forceEmitOnNextSwap = false;
      this.silentSwapOnce = false;
    }
    return true;
  }

  private applyTarget(
    target: { name?: string; index?: number },
    source: RendererEventSource,
    force = false,
  ): void {
    const index = resolveSheetIndex(this.sheetList, target);
    if (index < 0) {
      // 控件未就绪时记录意图；目标不存在时静默忽略
      if (this.sheetList.length === 0) {
        this.pendingTarget = { name: target.name, index: target.index };
      }
      return;
    }
    if (!force && index === this.sheetState.sheetIndex) return;
    this.activateSheet(index, source, { force });
  }

  private calculateDimensions(): { width: number; height: number } {
    const el = this.containerRef()?.nativeElement;
    if (!el) return { width: 800, height: 600 };
    const rawWidth = el.clientWidth;
    const rawHeight = el.clientHeight;
    const width = rawWidth > 100 ? rawWidth : 800;
    const height = rawHeight > 100 ? rawHeight : 600;
    return { width, height };
  }

  private resolveInitialTarget(preserveSheet: boolean): number {
    if (preserveSheet) this.preservedSheetName = this.sheetState.sheetName;

    const pending = this.pendingTarget;
    if (pending) {
      const resolved = resolveSheetIndex(this.sheetList, {
        name: typeof pending.name === 'string' ? pending.name : undefined,
        index: typeof pending.index === 'number' ? pending.index : undefined,
      });
      if (resolved >= 0) {
        this.pendingTarget = null;
        this.preservedSheetName = null;
        return resolved;
      }
    }

    if (this.preservedSheetName) {
      const resolved = resolveSheetIndex(this.sheetList, { name: this.preservedSheetName });
      this.preservedSheetName = null;
      if (resolved >= 0) return resolved;
    }

    this.preservedSheetName = null;
    return 0;
  }

  private mountSpreadsheet({
    initial,
    preserveSheet = false,
  }: {
    initial: boolean;
    preserveSheet?: boolean;
  }): void {
    const el = this.containerRef()?.nativeElement;
    if (!el || !this.sheetData) return;

    // 先销毁上一代控件（会清空容器），再创建新实例，避免 destroyNative 清掉新控件
    this.bridge.releaseNative();

    el.innerHTML = '';

    const { width, height } = this.calculateDimensions();
    const isMobile = width < 640;

    const s = new Spreadsheet(el, {
      mode: 'read',
      showToolbar: false,
      showContextmenu: false,
      showGrid: true,
      row: {
        len: this.rowLen,
        height: 25,
      },
      col: {
        len: 26,
        width: isMobile ? 80 : 100,
        indexWidth: isMobile ? 40 : 60,
        minWidth: isMobile ? 40 : 60,
      },
      view: {
        height: () => height,
        width: () => width,
      },
    });

    s.loadData(this.sheetData as unknown as Record<string, unknown>);
    this.spreadsheet = s;

    const target = this.resolveInitialTarget(preserveSheet);
    this.bridge.setNative(s, el);
    if (target > 0) this.activateSheet(target, 'init', { silent: true });
    if (!initial) this.emitInitialOnce();
  }

  private controlledTarget(): { name?: string; index?: number } | null {
    const name = this.activeSheetName();
    const index = this.activeSheetIndex();
    if (typeof name === 'string' && name) return { name };
    if (typeof index === 'number') return { index };
    return null;
  }

  private async loadExcel(): Promise<void> {
    this.events?.reporter.begin(this.url());
    if (!this.containerRef()?.nativeElement) return;

    this.loading.set(true);
    this.error.set(null);
    this.preservedSheetName = null;

    try {
      const fetcher = this.request?.fetcher() ?? ((u: string, init?: RequestInit) => fetch(u, init));
      const response = await fetcher(this.url(), {
        mode: 'cors',
        credentials: 'omit',
        redirect: 'follow',
      });

      if (!response.ok) {
        if (response.status === 404) throw new Error(this.t('xlsx.not_found'));
        if (response.status === 403) throw new PreviewError('file.forbidden');
        throw new PreviewError('file.load_failed_status', { status: response.status });
      }

      const excelBuffer = normalizeExcelBuffer(await response.arrayBuffer());

      let data: XSheetData[];
      if (excelBuffer.byteLength === 0) {
        data = [{ name: 'Sheet1' }];
      } else if (isLegacyXls(excelBuffer)) {
        const legacyWorkbook = parseLegacyXls(excelBuffer);
        if (!legacyWorkbook || !Array.isArray(legacyWorkbook.sheets)) {
          throw new PreviewError('xlsx.invalid_legacy_data');
        }
        data = convertLegacyXlsToSpreadsheetData(legacyWorkbook);
      } else {
        data = convertWorkbookToSpreadsheetData(
          await loadXlsxWorkbook(excelBuffer),
        );
      }

      this.sheetData = data.length ? data : [{ name: 'Sheet1' }];
      this.sheetList = getSheetNames(this.sheetData).map((name) => ({ name }));
      this.sheetState = buildSheetState(this.sheetList, 0);
      // 保留渲染前收到的命令意图；受控参数优先
      const controlledTarget = this.controlledTarget();
      if (controlledTarget) this.pendingTarget = controlledTarget;
      this.rowLen = getSpreadsheetRowCount(data);
      this.mountSpreadsheet({ initial: true });
      this.loading.set(false);
      this.events?.reporter.ready();
      this.emitInitialOnce();
    } catch (err) {
      console.error(this.t('xlsx.parse_failed') + ':', err);
      let errorMsg = this.t('xlsx.parse_failed');
      if (err instanceof Error) errorMsg = translateError(this.t, err);
      this.error.set(errorMsg);
      this.loading.set(false);
      this.events?.reporter.error(err);
    }
  }
}
