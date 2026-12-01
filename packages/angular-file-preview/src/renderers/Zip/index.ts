import { PreviewError } from '../../fp-core';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type JSZip from 'jszip';
import {
  loadZip,
  listZipEntries,
  buildZipTree,
  readZipEntryBlob,
  inferMimeType,
  type ZipTreeNode,
  type PreviewFileInput,
  type PreviewErrorPayload,
} from '../../fp-core';
import { LocaleService, getFallbackTranslator } from '../../di/locale.service';
import { RequestService } from '../../di/request.service';
import { PreviewEventsService } from '../../di/preview-events.service';
import { FilePreviewContent } from '../../file-preview-content';
import { RendererBridgeService } from '../../di/renderer-bridge.service';
import { ResizableSplit } from '../../components/resizable-split';
import { RendererError } from '../RendererError';
import { ToolbarEventEmitter } from '../base.types';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';
import { ZipTreeItem } from './tree-item';

export interface ZipToolbarStats {
  files: number;
  dirs: number;
  size: number;
}

interface SelectedPreview {
  path: string;
  name: string;
  size: number;
  blobUrl: string;
}

interface HoverTipState {
  text: string;
  x: number;
  y: number;
}

const ZIP_TIP_STYLE_ID = 'afp-zip-tip-styles';

function ensureZipTipStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(ZIP_TIP_STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = ZIP_TIP_STYLE_ID;
  el.textContent = `
    .afp-zip-tip {
      position: fixed;
      z-index: 2147483647 !important;
      pointer-events: none;
      transform: translateY(-50%);
      padding: 4px 8px;
      background: rgba(0, 0, 0, 0.85);
      color: var(--fp-fg-primary, #fff);
      font-size: 12px;
      line-height: 1.5;
      border-radius: 4px;
      white-space: nowrap;
      max-width: min(320px, calc(100vw - 16px));
      overflow: hidden;
      text-overflow: ellipsis;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
    }
  `;
  document.head.appendChild(el);
}

@Component({
  selector: 'afp-zip-renderer',
  standalone: true,
  imports: [RendererError, ResizableSplit, ZipTreeItem, FilePreviewContent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'afp-block afp-w-full afp-h-full' },
  template: `
    @if (loading()) {
      <div class="afp-renderer-loading">
        <div class="afp-renderer-loading-content">
          <div class="afp-renderer-spinner"></div>
          <span class="afp-renderer-loading-text">{{ t('common.loading') }}</span>
        </div>
      </div>
    } @else if (error() || !tree()) {
      <afp-renderer-error [message]="error() || t('zip.parse_failed')" />
    } @else {
      <afp-resizable-split
        [initialLeftWidth]="280"
        [minLeftWidth]="180"
        [maxLeftWidth]="560"
        storageKey="afp-zip-split-left"
        [mobileTabMode]="true"
        [leftTabLabel]="t('zip.file_tree')"
        [rightTabLabel]="t('toolbar.preview')"
      >
        <div splitLeft class="afp-w-full afp-h-full afp-overflow-auto">
          @for (child of tree()!.children || []; track child.path) {
            <afp-zip-tree-item
              [node]="child"
              [depth]="0"
              [selectedPath]="selected()?.path ?? null"
              [expanded]="expanded()"
              (toggle)="handleToggle($event)"
              (select)="handleSelect($event)"
              (hover)="handleHover($event)"
              (leave)="handleLeave()"
            />
          }
        </div>
        <div splitRight class="afp-w-full afp-h-full afp-flex afp-flex-col">
          @if (previewLoading()) {
            <div class="afp-renderer-loading afp-flex-1">
              <div class="afp-renderer-loading-content">
                <div class="afp-renderer-spinner"></div>
                <span class="afp-renderer-loading-text">{{ t('common.loading') }}</span>
              </div>
            </div>
          } @else if (previewError()) {
            <div class="afp-flex-1">
              <afp-renderer-error [message]="previewError()!" />
            </div>
          } @else if (!selected()) {
            <div class="afp-flex-1 afp-flex afp-items-center afp-justify-center afp-text-fg-muted afp-text-sm afp-p-6">
              {{ t('zip.select_file') }}
            </div>
          } @else {
            <div class="afp-flex-1 afp-min-h-0 afp-overflow-hidden afp-flex afp-relative afp-z-0">
              <FilePreviewContent
                #innerContent
                mode="embed"
                [files]="previewFiles()"
                [currentIndex]="0"
                [zipNestingDepth]="nestingDepth() + 1"
                (error)="onNestedError($event)"
              />
            </div>
          }
        </div>
      </afp-resizable-split>
    }
  `,
})
export class ZipRenderer implements RendererHandle {
  url = input.required<string>();
  nestingDepth = input(0);

  private readonly emitter = new ToolbarEventEmitter();
  private readonly locale = inject(LocaleService, { optional: true });
  private readonly request = inject(RequestService, { optional: true });
  private readonly events = inject(PreviewEventsService, { optional: true });
  protected readonly t = this.locale?.translate ?? getFallbackTranslator();
  private readonly splitRef = viewChild(ResizableSplit);
  private readonly innerContent = viewChild(FilePreviewContent);
  private readonly rendererBridge = inject(RendererBridgeService, { optional: true });
  /** 外层 ZIP 渲染器也注册桥：宿主可读 zip 状态，内层事件经 forward 透传 */
  private readonly bridge = this.rendererBridge?.createBridge({
    id: 'zip' as const,
    getState: () => {
      const stats = this.totalStats();
      return {
        files: stats?.files ?? 0,
        dirs: stats?.dirs ?? 0,
        size: stats?.size ?? 0,
        selectedPath: this.selected()?.path ?? null,
      };
    },
    attach: () => {},
    destroyNative: () => {},
  });
  private stopInnerRendererEvents: (() => void) | null = null;

  readonly zip = signal<JSZip | null>(null);
  readonly tree = signal<ZipTreeNode | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly expanded = signal<Set<string>>(new Set(['']));
  readonly selected = signal<SelectedPreview | null>(null);
  readonly previewLoading = signal(false);
  readonly previewError = signal<string | null>(null);
  readonly hoverTip = signal<HoverTipState | null>(null);
  private selectingPath: string | null = null;

  readonly totalStats = computed<ZipToolbarStats | null>(() => {
    const root = this.tree();
    if (!root) return null;
    let files = 0, dirs = 0, size = 0;
    const walk = (n: ZipTreeNode) => {
      if (n.isDir) { if (n.path) dirs++; n.children?.forEach(walk); }
      else { files++; size += n.size; }
    };
    walk(root);
    return { files, dirs, size };
  });

  readonly previewFiles = computed<PreviewFileInput[]>(() => {
    const sel = this.selected();
    if (!sel) return [];
    return [{ name: sel.name, url: sel.blobUrl, type: inferMimeType(sel.name) }];
  });

  private tipEl: HTMLDivElement | null = null;

  constructor() {
    ensureZipTipStyles();

    effect(() => {
      const url = this.url();
      if (!url) return;
      untracked(() => { void this.load(); });
    });

    effect(() => {
      this.totalStats();
      this.emitter.notify();
    });

    effect(() => {
      const tip = this.hoverTip();
      untracked(() => this.syncTip(tip));
    });

    // 嵌套预览的事件透传：带 path 转发到外层 Hub
    effect(() => {
      const inner = this.innerContent();
      const sel = this.selected();
      untracked(() => {
        this.stopInnerRendererEvents?.();
        this.stopInnerRendererEvents = null;
        if (!inner || !sel || !this.rendererBridge) return;
        const path = sel.path.split('/').filter(Boolean);
        this.stopInnerRendererEvents = inner.onAny((event) => {
          this.rendererBridge?.forward(path.length > 0 ? { ...event, path } : event);
        });
      });
    });

    inject(DestroyRef).onDestroy(() => {
      this.bridge?.dispose();
      this.stopInnerRendererEvents?.();
      this.stopInnerRendererEvents = null;
      this.revokeCurrent();
      this.syncTip(null);
    });
  }

  getToolbarGroups = (): ToolbarGroup[] => [];

  onToolbarChange = (listener: () => void) => this.emitter.subscribe(listener);

  /** 内嵌预览失败时向容器文件上报（归属当前 ZIP 文件） */
  protected onNestedError(payload: PreviewErrorPayload): void {
    this.events?.reporter.error(payload.error, payload.stage);
  }

  handleToggle(path: string): void {
    const next = new Set(this.expanded());
    if (next.has(path)) next.delete(path);
    else next.add(path);
    this.expanded.set(next);
  }

  handleHover(payload: { text: string; rect: DOMRect }): void {
    const maxX = typeof window !== 'undefined' ? window.innerWidth - 328 : payload.rect.right + 8;
    this.hoverTip.set({ text: payload.text, x: Math.max(8, Math.min(payload.rect.right + 8, maxX)), y: payload.rect.top + payload.rect.height / 2 });
  }

  handleLeave(): void {
    this.hoverTip.set(null);
  }

  async handleSelect(node: ZipTreeNode): Promise<void> {
    const z = this.zip();
    if (!z || node.isDir || this.selected()?.path === node.path || this.selectingPath === node.path) return;
    this.selectingPath = node.path;
    this.revokeCurrent();
    this.selected.set(null);
    this.previewLoading.set(true);
    this.previewError.set(null);

    try {
      const mime = inferMimeType(node.name);
      const blob = await readZipEntryBlob(z, node.path, mime !== 'application/octet-stream' ? mime : undefined);
      const blobUrl = URL.createObjectURL(blob);
      this.selected.set({ path: node.path, name: node.name, size: node.size, blobUrl });
      this.splitRef()?.switchTab('right');
    } catch (err) {
      console.error(err);
      this.previewError.set(this.t('zip.entry_read_failed'));
      this.splitRef()?.switchTab('right');
    } finally {
      this.previewLoading.set(false);
      if (this.selectingPath === node.path) this.selectingPath = null;
    }
  }

  private revokeCurrent(): void {
    const sel = this.selected();
    if (sel?.blobUrl) URL.revokeObjectURL(sel.blobUrl);
  }

  private syncTip(tip: HoverTipState | null): void {
    if (!tip) {
      this.tipEl?.remove();
      this.tipEl = null;
      return;
    }
    if (!this.tipEl) {
      this.tipEl = document.createElement('div');
      this.tipEl.className = 'afp-zip-tip';
      this.tipEl.style.position = 'fixed';
      this.tipEl.style.setProperty('z-index', '2147483647', 'important');
      this.tipEl.style.pointerEvents = 'none';
      this.tipEl.style.transform = 'translateY(-50%)';
      this.tipEl.style.display = 'block';
      document.body.appendChild(this.tipEl);
    }
    this.tipEl.style.left = `${tip.x}px`;
    this.tipEl.style.top = `${tip.y}px`;
    this.tipEl.textContent = tip.text;
  }

  private async load(): Promise<void> {
    this.events?.reporter.begin(this.url());
    this.revokeCurrent();
    this.selected.set(null);
    this.loading.set(true);
    this.error.set(null);
    try {
      const fetcher = this.request?.fetcher() ?? ((u: string, init?: RequestInit) => fetch(u, init));
      const res = await fetcher(this.url());
      if (!res.ok) throw new PreviewError('common.load_failed');
      const buf = await res.arrayBuffer();
      const z = await loadZip(buf);
      const entries = listZipEntries(z);
      const root = buildZipTree(entries);
      this.zip.set(z);
      this.tree.set(root);
      const init = new Set<string>(['']);
      if (root.children) for (const c of root.children) if (c.isDir) init.add(c.path);
      this.expanded.set(init);
      this.events?.reporter.ready();
    } catch (err) {
      console.error(err);
      this.error.set(this.t('zip.load_failed'));
      this.events?.reporter.error(err);
    } finally {
      this.loading.set(false);
    }
  }
}
