import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import Spreadsheet from 'x-data-spreadsheet';
import {
  parseCsv,
  guessCsvDelimiter,
  fetchTextUtf8,
  convertCsvToSpreadsheetData,
} from '../../fp-core';
import { LocaleService, getFallbackTranslator } from '../../di/locale.service';
import { RequestService } from '../../di/request.service';
import { PreviewEventsService } from '../../di/preview-events.service';
import { RendererBridgeService } from '../../di/renderer-bridge.service';
import { RendererError } from '../RendererError';
import { createNoopRendererBridge, type RendererBridge } from '../../fp-core';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';

@Component({
  selector: 'afp-csv-renderer',
  standalone: true,
  imports: [RendererError],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'afp-block afp-w-full afp-h-full' },
  template: `
    <div class="afp-relative afp-flex afp-flex-col afp-items-center afp-w-full afp-h-full">
      @if (loading()) {
        <div
          class="afp-absolute afp-inset-0 afp-renderer-loading afp-bg-surface-toolbar afp-backdrop-blur-sm afp-z-10"
        >
          <div class="afp-renderer-loading-content">
            <div class="afp-renderer-spinner"></div>
            <p class="afp-renderer-loading-text">{{ t('csv.loading') }}</p>
          </div>
        </div>
      }

      @if (error() && !loading()) {
        <afp-renderer-error
          [message]="error()!"
          class="afp-absolute afp-inset-0 afp-bg-surface-toolbar afp-backdrop-blur-sm afp-z-10"
        />
      }

      @if (!error()) {
        <div
          #container
          class="xlsx-spreadsheet-container afp-w-full afp-h-full"
          [style.opacity]="loading() ? 0 : 1"
        ></div>
      }
    </div>
  `,
})
export class CsvRenderer implements RendererHandle {
  url = input.required<string>();
  fileName = input.required<string>();

  private readonly locale = inject(LocaleService, { optional: true });
  private readonly request = inject(RequestService, { optional: true });
  private readonly events = inject(PreviewEventsService, { optional: true });
  private readonly rendererBridge = inject(RendererBridgeService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private readonly bridge: RendererBridge<Record<string, never>> = (() => {
    const spec = {
      id: 'csv' as const,
      getState: () => ({}),
      attach: () => {},
      destroyNative: () => {
        const el = this.container()?.nativeElement;
        if (el) el.innerHTML = '';
      },
    };
    return this.rendererBridge
      ? this.rendererBridge.createBridge(spec)
      : createNoopRendererBridge(spec);
  })();
  protected readonly t = this.locale?.translate ?? getFallbackTranslator();

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  private readonly container = viewChild<ElementRef<HTMLDivElement>>('container');

  private sheetData: Record<string, unknown>[] | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimeout: number | null = null;
  private lastDimensions = { width: 0, height: 0 };
  private urlWatchStarted = false;

  constructor() {
    afterNextRender(() => {
      const el = this.container()?.nativeElement;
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
          if (this.sheetData) this.mountSpreadsheet();
        }, 500);
      });

      this.resizeObserver.observe(el);

      setTimeout(() => {
        requestAnimationFrame(() => this.loadCsv());
      }, 100);
    });

    effect(() => {
      this.url();
      if (!this.urlWatchStarted) {
        this.urlWatchStarted = true;
        return;
      }
      void this.loadCsv();
    });

    this.destroyRef.onDestroy(() => {
      this.bridge.dispose();
      this.resizeObserver?.disconnect();
      this.resizeObserver = null;
      if (this.resizeTimeout !== null) clearTimeout(this.resizeTimeout);
      this.sheetData = null;
      const el = this.container()?.nativeElement;
      if (el) el.innerHTML = '';
    });
  }

  getToolbarGroups = (): ToolbarGroup[] => [];

  private calculateDimensions() {
    const el = this.container()?.nativeElement;
    if (!el) return { width: 800, height: 600 };
    const rawWidth = el.clientWidth;
    const rawHeight = el.clientHeight;
    const width = rawWidth > 100 ? rawWidth : 800;
    const height = rawHeight > 100 ? rawHeight : 600;
    return { width, height };
  }

  private mountSpreadsheet(): void {
    const el = this.container()?.nativeElement;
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
        len: 100,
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

    s.loadData(this.sheetData);
  }

  private async loadCsv(): Promise<void> {
    this.events?.reporter.begin(this.url());
    if (!this.container()?.nativeElement) return;

    this.loading.set(true);
    this.error.set(null);

    try {
      const fetcher = this.request?.fetcher() ?? ((u: string, init?: RequestInit) => fetch(u, init));
      const text = await fetchTextUtf8(this.url(), { fetcher });
      const parsed = parseCsv(text, { delimiter: guessCsvDelimiter(this.fileName()) });
      const data = convertCsvToSpreadsheetData(parsed.header, parsed.rows, this.fileName());

      this.sheetData = data as unknown as Record<string, unknown>[];
      this.mountSpreadsheet();
      this.loading.set(false);
      this.events?.reporter.ready();
    } catch (err) {
      console.error(this.t('csv.parse_failed') + ':', err);
      this.error.set(this.t('csv.load_failed'));
      this.loading.set(false);
      this.events?.reporter.error(err);
    }
  }
}
