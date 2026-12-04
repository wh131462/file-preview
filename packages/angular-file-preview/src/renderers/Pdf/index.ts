import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import {
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  configurePdfWorker,
  createPdfDocumentController,
  getPdfDocumentOptions,
  installUint8ArrayHexBase64Polyfill,
  renderPdfOutlineHtml,
  type PdfJsLike,
} from '../../fp-core';
// @ts-ignore - pdfjs-dist 类型路径
// Electron 环境使用 legacy 构建版本以避免 Web Streams API 兼容性问题
// 参考: https://github.com/mozilla/pdf.js/issues/16214
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { X, ZoomIn, ZoomOut, ChevronLeft, ChevronRight, Menu, RefreshCw } from 'lucide-angular';
import { LucideAngularModule } from 'lucide-angular';
import { LocaleService, getFallbackTranslator } from '../../di/locale.service';
import { PreviewEventsService } from '../../di/preview-events.service';
import { RendererError } from '../RendererError';
import { ToolbarEventEmitter } from '../base.types';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';

installUint8ArrayHexBase64Polyfill();

/**
 * 准备 PDF worker。
 * - 浏览器：使用 CDN 上的 legacy worker（独立 worker 线程，性能好）。
 * - Electron：worker 独立作用域缺 Uint8Array hex/base64 polyfill，会抛 `toHex is not a function`。
 *   将 worker 模块挂到 `globalThis.pdfjsWorker`，强制 pdfjs 主线程执行 worker 逻辑，
 *   复用主线程已装的 polyfill，并绕开 CDN / worker 作用域问题。
 */
let pdfWorkerPrepared: Promise<void> | null = null;
function preparePdfWorker(): Promise<void> {
  if (pdfWorkerPrepared) return pdfWorkerPrepared;
  pdfWorkerPrepared = (async () => {
    const isElectron = typeof navigator !== 'undefined' && /electron/i.test(navigator.userAgent);
    if (isElectron) {
      const g = globalThis as any;
      if (typeof globalThis !== 'undefined' && !g.pdfjsWorker) {
        // @ts-ignore - pdfjs worker 无类型声明
        const workerModule = await import(/* webpackChunkName: "pdf.worker" */ /* @vite-ignore */ 'pdfjs-dist/legacy/build/pdf.worker.mjs');
        g.pdfjsWorker = workerModule;
      }
    }

    const configuredOptions = getPdfDocumentOptions();
    configurePdfWorker(pdfjsLib, {
      ...configuredOptions,
      workerSrc: pdfjsLib.GlobalWorkerOptions.workerSrc || undefined,
    });
  })();
  return pdfWorkerPrepared;
}

@Component({
  selector: 'afp-pdf-renderer',
  standalone: true,
  imports: [RendererError, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'afp-block afp-w-full afp-h-full' },
  template: `
    <div class="afp-relative afp-w-full afp-h-full">
      @if (pdfState().outline.length > 0) {
        <div
          class="afp-absolute afp-inset-0 afp-z-20 afp-flex afp-transition-opacity afp-duration-300"
          [style.opacity]="pdfState().showOutline ? 1 : 0"
          [style.pointer-events]="pdfState().showOutline ? 'auto' : 'none'"
        >
          <div
            class="afp-w-72 afp-max-w-[80%] afp-h-full afp-bg-surface-overlay afp-backdrop-blur-xl afp-border-r afp-border-line-weak afp-flex afp-flex-col afp-shadow-2xl afp-transition-transform afp-duration-300"
            [style.transform]="pdfState().showOutline ? 'translateX(0)' : 'translateX(-100%)'"
          >
            <div class="afp-flex afp-items-center afp-justify-between afp-px-4 afp-py-3 afp-border-b afp-border-line-weak afp-flex-shrink-0">
              <span class="afp-text-fg-primary afp-font-medium afp-text-sm">{{ t('toolbar.outline') }}</span>
              <button
                type="button"
                class="afp-text-fg-tertiary hover:afp-text-fg-primary afp-transition-colors"
                (click)="pdfCtrl.setShowOutline(false)"
              >
                <i-lucide [img]="xIcon" class="afp-w-4 afp-h-4" />
              </button>
            </div>
            <div
              class="afp-flex-1 afp-overflow-y-auto afp-py-4 afp-px-1 outline-items"
              [innerHTML]="trust(outlineHtml())"
              (click)="onOutlineClick($event)"
            ></div>
          </div>
          <div
            class="afp-flex-1 afp-transition-opacity afp-duration-300"
            (click)="pdfCtrl.setShowOutline(false)"
          ></div>
        </div>
      }

      <div #scrollContainerRef class="afp-pdf-container afp-w-full afp-h-full afp-overflow-auto">
        @if (pdfState().error; as err) {
          <afp-renderer-error [message]="err" />
        }

        @if (!pdfState().error && (pdfState().loading || !pdfState().initialPageReady)) {
          <div class="afp-renderer-loading">
            <div class="afp-renderer-loading-content">
              <div class="afp-renderer-spinner"></div>
              <span class="afp-renderer-loading-text">{{ t('common.loading') }}</span>
            </div>
          </div>
        }

        @if (!pdfState().error) {
          <div class="afp-flex afp-flex-col afp-items-center afp-w-full">
            <div
              class="pdf-pages afp-flex afp-flex-col afp-gap-4 afp-w-full afp-items-center"
              [style.visibility]="pdfState().loading || !pdfState().initialPageReady ? 'hidden' : 'visible'"
            ></div>
          </div>
        }
      </div>
    </div>
  `,
})
export class PdfRenderer implements RendererHandle {
  url = input.required<string>();

  private readonly emitter = new ToolbarEventEmitter();
  private readonly locale = inject(LocaleService, { optional: true });
  private readonly events = inject(PreviewEventsService, { optional: true });
  private readonly sanitizer = inject(DomSanitizer);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly t = this.locale?.translate ?? getFallbackTranslator();

  protected readonly xIcon = X;

  private readonly scrollContainerRef = viewChild<ElementRef<HTMLDivElement>>('scrollContainerRef');

  protected readonly pdfCtrl = createPdfDocumentController({
    pdfjsLib: pdfjsLib as unknown as PdfJsLike,
    prepareWorker: preparePdfWorker,
    getDocumentOptions: getPdfDocumentOptions,
    classPrefix: 'afp',
    sizeElementToViewport: true,
    getTranslator: () => this.t,
    reporter: this.events?.reporter,
  });

  readonly pdfState = signal(this.pdfCtrl.getState());

  readonly outlineHtml = computed(() =>
    renderPdfOutlineHtml(this.pdfState().outline, this.pdfState().activeOutlineItem, 'afp'),
  );

  constructor() {
    const unsub = this.pdfCtrl.subscribe((next) => this.pdfState.set(next));

    afterNextRender(() => {
      const container = this.scrollContainerRef()?.nativeElement;
      if (container) {
        this.pdfCtrl.mount(container);
      }
    });

    this.destroyRef.onDestroy(() => {
      unsub();
      this.pdfCtrl.dispose();
    });

    effect(() => {
      const state = this.pdfState();
      state.zoom;
      state.currentPage;
      state.numPages;
      state.showOutline;
      state.outline.length;
      this.emitter.notify();
    });

    effect(() => {
      const url = this.url();
      if (url) {
        untracked(() => {
          void this.pdfCtrl.load(url);
        });
      }
    });

    effect(() => {
      const state = this.pdfState();
      if (state.numPages > 0 && !state.error) {
        untracked(() => {
          queueMicrotask(() => this.pdfCtrl.syncPlaceholders());
        });
      }
    });
  }

  getToolbarGroups = (): ToolbarGroup[] => {
    const groups: ToolbarGroup[] = [];
    const state = this.pdfState();

    if (state.numPages === 0) return groups;

    if (state.outline.length > 0) {
      groups.push({
        items: [
          {
            type: 'button',
            icon: Menu,
            tooltip: this.t('toolbar.outline'),
            action: () => this.pdfCtrl.toggleOutline(),
            active: state.showOutline,
          },
        ],
      });
    }

    groups.push({
      items: [
        {
          type: 'button',
          icon: ChevronLeft,
          tooltip: this.t('toolbar.prev_page'),
          action: () => this.pdfCtrl.prevPage(),
          disabled: state.currentPage <= 1,
        },
        {
          type: 'text',
          content: `${state.currentPage} / ${state.numPages}`,
          minWidth: '4rem',
        },
        {
          type: 'button',
          icon: ChevronRight,
          tooltip: this.t('toolbar.next_page'),
          action: () => this.pdfCtrl.nextPage(),
          disabled: state.currentPage >= state.numPages,
        },
      ],
    });

    groups.push({
      items: [
        {
          type: 'button',
          icon: ZoomOut,
          tooltip: this.t('toolbar.zoom_out'),
          action: () => this.pdfCtrl.zoomOut(),
          disabled: state.zoom <= PDF_MIN_ZOOM,
        },
        {
          type: 'text',
          content: `${Math.round(state.zoom * 100)}%`,
          minWidth: '3rem',
        },
        {
          type: 'button',
          icon: ZoomIn,
          tooltip: this.t('toolbar.zoom_in'),
          action: () => this.pdfCtrl.zoomIn(),
          disabled: state.zoom >= PDF_MAX_ZOOM,
        },
      ],
    });

    groups.push({
      items: [
        {
          type: 'button',
          icon: RefreshCw,
          tooltip: this.t('toolbar.reset'),
          action: () => this.pdfCtrl.resetZoom(),
        },
      ],
    });

    return groups;
  };

  onToolbarChange = (listener: () => void) => this.emitter.subscribe(listener);

  protected trust(html: string) {
    return this.sanitizer.bypassSecurityTrustHtml(html);
  }

  protected onOutlineClick(e: Event): void {
    const target = e.target as HTMLElement;
    const button = target.closest('[data-outline-key]');
    if (!button) return;

    const itemKey = button.getAttribute('data-outline-key');
    const destStr = button.getAttribute('data-outline-dest');
    if (!itemKey || !destStr) return;

    try {
      const dest = JSON.parse(destStr);
      void this.pdfCtrl.jumpToOutline(dest, itemKey, 300);
    } catch (err) {
      console.error(this.t('pdf.outline_target_failed') + ':', err);
    }
  }
}
