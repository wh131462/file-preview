import {
  PreviewError,
  IMAGE_MAX_ZOOM,
  IMAGE_MIN_ZOOM,
  createImageDecodeController,
  createImageViewportController,
  formatFileSize,
  getImageTransformCss,
  type PreviewFile,
} from '../../fp-core';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  untracked,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { LucideAngularModule, ZoomIn, ZoomOut, RotateCw, RotateCcw, Scan, RefreshCw, Maximize2 } from 'lucide-angular';
import { LocaleService, getFallbackTranslator } from '../../di/locale.service';
import { RequestService } from '../../di/request.service';
import { PreviewEventsService } from '../../di/preview-events.service';
import { RendererError } from '../RendererError';
import { ToolbarEventEmitter } from '../base.types';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';

@Component({
  selector: 'afp-image-renderer',
  standalone: true,
  imports: [LucideAngularModule, RendererError],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'afp-block afp-w-full afp-h-full' },
  template: `
    <div
      #containerRef
      class="afp-relative afp-flex afp-items-center afp-justify-center afp-w-full afp-h-full afp-overflow-hidden"
      [style.cursor]="viewport().isDragging ? 'grabbing' : 'grab'"
      [style.touch-action]="'none'"
      (mousedown)="viewportCtrl.handleMouseDown($event)"
      (mousemove)="viewportCtrl.handleMouseMove($event, containerEl())"
      (mouseup)="viewportCtrl.handleMouseUp()"
      (mouseleave)="viewportCtrl.handleMouseUp()"
    >
      @if (decodeState().decoding) {
        <div class="afp-absolute afp-inset-0 afp-renderer-loading afp-bg-surface-1/80 afp-z-10">
          <div class="afp-renderer-loading-content">
            <div class="afp-renderer-spinner"></div>
            <p class="afp-renderer-loading-text">
              {{ t('image.decoding') }}
              @if (decodeState().decodeProgress > 0) {
                <span>{{ Math.round(decodeState().decodeProgress) }}%</span>
              }
            </p>
          </div>
        </div>
      }

      @if (decodeState().decodeError; as detail) {
        <afp-renderer-error [message]="t('image.decode_failed')" [detail]="detail" />
      }

      @if (!loaded() && !error() && !decodeState().decoding && !decodeState().decodeError) {
        <div class="afp-renderer-loading">
          <div class="afp-renderer-loading-content">
            <div class="afp-renderer-spinner"></div>
            <span class="afp-renderer-loading-text">{{ t('common.loading') }}</span>
          </div>
        </div>
      }

      @if (error(); as err) {
        <afp-renderer-error [message]="err" />
      }

      @if (decodeState().imageSrc) {
        <img
          #imgRef
          [src]="decodeState().imageSrc"
          alt=""
          class="afp-max-w-none afp-select-none"
          [class.afp-hidden]="!loaded() || !!error() || !!decodeState().decodeError"
          [style.transform]="transformCss()"
          [style.transform-origin]="'center'"
          [style.transition]="viewport().isDragging ? 'none' : 'transform 0.3s ease-out'"
          [style.opacity]="loaded() && !error() && !decodeState().decodeError ? 1 : 0"
          [draggable]="false"
          (load)="handleLoad($event)"
          (error)="handleError()"
          (dblclick)="viewportCtrl.doubleClick()"
        />
      }

      @if (loaded() && !error() && viewport().naturalSize.width > 0) {
        <div class="afp-absolute afp-bottom-2 afp-right-3 afp-text-[10px] afp-text-fg-disabled hover:afp-text-fg-secondary afp-transition-colors afp-pointer-events-auto afp-select-none afp-cursor-default">
          {{ viewport().naturalSize.width }} × {{ viewport().naturalSize.height }}{{ sizeText() }}
        </div>
      }

      @if (decodeState().totalPages > 1) {
        <div class="afp-absolute afp-bottom-2 afp-left-1/2 -afp-translate-x-1/2 afp-flex afp-items-center afp-gap-2 afp-px-3 afp-py-1.5 afp-bg-surface-toolbar afp-border afp-border-line afp-rounded-lg afp-text-sm afp-text-fg-primary afp-shadow-md">
          <button
            type="button"
            [disabled]="decodeState().currentPage <= 1 || decodeState().decoding"
            class="afp-px-2 afp-py-0.5 afp-rounded hover:afp-bg-surface-nav-hover disabled:afp-opacity-40 disabled:afp-cursor-not-allowed"
            (click)="decodeCtrl.goToPage(decodeState().currentPage - 1)"
          >
            {{ t('toolbar.prev_page') }}
          </button>
          <span class="afp-text-fg-secondary afp-tabular-nums">
            {{ decodeState().currentPage }} / {{ decodeState().totalPages }}
          </span>
          <button
            type="button"
            [disabled]="decodeState().currentPage >= decodeState().totalPages || decodeState().decoding"
            class="afp-px-2 afp-py-0.5 afp-rounded hover:afp-bg-surface-nav-hover disabled:afp-opacity-40 disabled:afp-cursor-not-allowed"
            (click)="decodeCtrl.goToPage(decodeState().currentPage + 1)"
          >
            {{ t('toolbar.next_page') }}
          </button>
        </div>
      }
    </div>
  `,
})
export class ImageRenderer implements RendererHandle {
  url = input.required<string>();
  fileSize = input<number | undefined>(undefined);
  file = input<PreviewFile | File | undefined>(undefined);

  private readonly emitter = new ToolbarEventEmitter();
  private readonly locale = inject(LocaleService, { optional: true });
  private readonly request = inject(RequestService, { optional: true });
  private readonly events = inject(PreviewEventsService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  protected readonly t = this.locale?.translate ?? getFallbackTranslator();
  protected readonly Math = Math;

  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  protected readonly containerRef = viewChild<ElementRef<HTMLDivElement>>('containerRef');
  protected readonly containerEl = computed(() => this.containerRef()?.nativeElement ?? null);

  protected readonly viewportCtrl = createImageViewportController();
  protected readonly decodeCtrl = createImageDecodeController({
    getFetcher: () => this.request?.fetcher() ?? ((u: string, init?: RequestInit) => fetch(u, init)),
    getTranslator: () => this.t,
    reporter: this.events?.reporter,
  });

  readonly viewport = signal(this.viewportCtrl.getState());
  readonly decodeState = signal(this.decodeCtrl.getState());
  private unbindContainer: (() => void) | null = null;

  protected readonly sizeText = computed(() => {
    const size = this.fileSize();
    if (size == null) return '';
    return ` · ${formatFileSize(size)}`;
  });

  protected readonly transformCss = computed(() => getImageTransformCss(this.viewport()));

  constructor() {
    const unsubViewport = this.viewportCtrl.subscribe((next) => this.viewport.set(next));
    const unsubDecode = this.decodeCtrl.subscribe((next) => this.decodeState.set(next));

    effect(() => {
      const nextUrl = this.url();
      const nextFile = this.file();
      untracked(() => {
        this.loaded.set(false);
        this.error.set(null);
        this.viewportCtrl.resetForNewImage();
        void this.decodeCtrl.load(nextUrl, nextFile);
      });
    });

    effect(() => {
      this.viewport().zoom;
      this.viewport().rotation;
      this.emitter.notify();
    });

    afterNextRender(() => {
      const container = this.containerRef()?.nativeElement;
      if (container) {
        this.unbindContainer = this.viewportCtrl.bindContainer(container);
      }
    });

    this.destroyRef.onDestroy(() => {
      this.unbindContainer?.();
      this.unbindContainer = null;
      unsubViewport();
      unsubDecode();
      this.decodeCtrl.dispose();
    });
  }

  getToolbarGroups = (): ToolbarGroup[] => [
    {
      items: [
        {
          type: 'button',
          icon: ZoomOut,
          tooltip: this.t('toolbar.zoom_out'),
          action: () => this.viewportCtrl.zoomOut(),
          disabled: this.viewport().zoom <= IMAGE_MIN_ZOOM,
        },
        {
          type: 'text',
          content: `${Math.round(this.viewport().zoom * 100)}%`,
          minWidth: '3rem',
        },
        {
          type: 'button',
          icon: ZoomIn,
          tooltip: this.t('toolbar.zoom_in'),
          action: () => this.viewportCtrl.zoomIn(),
          disabled: this.viewport().zoom >= IMAGE_MAX_ZOOM,
        },
      ],
    },
    {
      items: [
        {
          type: 'button',
          icon: Scan,
          tooltip: this.t('toolbar.fit_to_window'),
          action: () => this.handleFitToWidth(),
        },
        {
          type: 'button',
          icon: Maximize2,
          tooltip: this.t('toolbar.original_size'),
          action: () => this.viewportCtrl.originalSize(),
        },
      ],
    },
    {
      items: [
        {
          type: 'button',
          icon: RotateCcw,
          tooltip: this.t('toolbar.rotate_left'),
          action: () => this.viewportCtrl.rotateLeft(),
        },
        {
          type: 'button',
          icon: RotateCw,
          tooltip: this.t('toolbar.rotate_right'),
          action: () => this.viewportCtrl.rotateRight(),
        },
      ],
    },
    {
      items: [
        {
          type: 'button',
          icon: RefreshCw,
          tooltip: this.t('toolbar.reset'),
          action: () => this.handleFitToWidth(),
        },
      ],
    },
  ];

  onToolbarChange = (listener: () => void) => this.emitter.subscribe(listener);

  private handleFitToWidth(): void {
    this.viewportCtrl.fitToContainer(this.containerEl());
  }

  protected handleLoad(e: Event): void {
    this.loaded.set(true);
    const img = e.currentTarget as HTMLImageElement;
    this.viewportCtrl.setNaturalSize(img.naturalWidth, img.naturalHeight, this.containerEl());
    this.events?.reporter.ready();
  }

  protected handleError(): void {
    this.error.set(this.t('image.load_failed'));
    this.loaded.set(true);
    this.events?.reporter.error(new PreviewError('image.load_failed'), 'request');
  }
}
