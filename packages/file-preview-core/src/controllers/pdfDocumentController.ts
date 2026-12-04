import type { PreviewReporter } from '../events';
import type { Translator } from '../i18n/types';

export const PDF_MIN_ZOOM = 0.5;
export const PDF_MAX_ZOOM = 3;
export const PDF_ZOOM_STEP = 0.1;

export interface PdfOutlineItem {
  title: string;
  dest: unknown;
  items?: PdfOutlineItem[];
}

export interface PdfPageProxyLike {
  getViewport(opts: { scale: number }): { width: number; height: number };
  render(opts: {
    canvasContext: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
    transform?: [number, number, number, number, number, number];
  }): {
    promise: Promise<void>;
    cancel(): void;
  };
}

export interface PdfDocumentProxyLike {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPageProxyLike>;
  getOutline(): Promise<PdfOutlineItem[] | null>;
  getDestination?(dest: string): Promise<unknown>;
  getPageIndex?(ref: unknown): Promise<number>;
  destroy(): void;
}

export interface PdfJsLike {
  getDocument(params: Record<string, unknown>): {
    promise: Promise<unknown>;
  };
}

export interface PdfDocumentState {
  zoom: number;
  currentPage: number;
  numPages: number;
  showOutline: boolean;
  error: string | null;
  loading: boolean;
  initialPageReady: boolean;
  outline: PdfOutlineItem[];
  activeOutlineItem: string | null;
}

export interface PdfDocumentControllerDeps {
  pdfjsLib: PdfJsLike;
  prepareWorker: () => Promise<void>;
  getDocumentOptions?: () => object | null | undefined;
  classPrefix: 'rfp' | 'vfp' | 'afp';
  /** 页面盒子是否设置为 viewport 宽（Angular 模板内 .pdf-pages 为全宽容器时需要开启） */
  sizeElementToViewport?: boolean;
  getTranslator: () => Translator;
  reporter?: PreviewReporter;
}

export interface PdfDocumentController {
  getState(): Readonly<PdfDocumentState>;
  subscribe(listener: (state: Readonly<PdfDocumentState>) => void): () => void;
  mount(scrollContainer: HTMLElement): void;
  unmount(): void;
  syncPlaceholders(): void;
  load(url: string): Promise<void>;
  zoomIn(): void;
  zoomOut(): void;
  resetZoom(): void;
  prevPage(): void;
  nextPage(): void;
  toggleOutline(): void;
  setShowOutline(open: boolean): void;
  jumpToOutline(dest: unknown, itemKey: string, autoCloseMs?: number): Promise<void>;
  dispose(): void;
}

interface PageState {
  element: HTMLDivElement;
  rendered: boolean;
  rendering: boolean;
  renderTask: { cancel(): void } | null;
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * 转义 HTML 文本与属性中的特殊字符，避免 PDF 大纲标题破坏 DOM 或注入标记。
 */
export function escapeHtmlText(input: string): string {
  return input.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * 生成供 innerHTML / v-html 使用的 PDF 大纲列表 HTML。
 */
export function renderPdfOutlineHtml(
  items: PdfOutlineItem[],
  activeKey: string | null,
  classPrefix: string,
  depth = 0,
): string {
  if (items.length === 0) return '';
  const body = items
    .map((item, i) => {
      const itemKey = `${item.title}-${i}-${depth}`;
      const isActive = activeKey === itemKey;
      const activeClass = isActive
        ? `${classPrefix}-bg-surface-2 ${classPrefix}-text-fg-primary ${classPrefix}-font-medium`
        : `${classPrefix}-text-fg-secondary hover:${classPrefix}-text-fg-primary hover:${classPrefix}-bg-surface-2`;
      const safeTitle = escapeHtmlText(item.title);
      const safeKey = escapeHtmlText(itemKey);
      const safeDest = escapeHtmlText(JSON.stringify(item.dest ?? null));
      const children =
        item.items && item.items.length > 0
          ? renderPdfOutlineHtml(item.items, activeKey, classPrefix, depth + 1)
          : '';

      return `<li style="margin-left: ${depth > 0 ? 16 : 0}px;">
      <button
        type="button"
        data-outline-key="${safeKey}"
        data-outline-dest="${safeDest}"
        class="${classPrefix}-w-full ${classPrefix}-text-left ${classPrefix}-py-2 ${classPrefix}-px-3 ${classPrefix}-text-sm ${classPrefix}-rounded ${classPrefix}-transition-all ${classPrefix}-truncate ${activeClass}"
        title="${safeTitle}"
      >
        ${safeTitle}
      </button>${children}</li>`;
    })
    .join('');
  return `<ul>${body}</ul>`;
}

/**
 * 根据当前页码在大纲映射中查找最接近的激活项 key。
 */
export function findActiveOutlineKey(
  outlinePageMap: ReadonlyMap<string, number>,
  currentPage: number,
): string | null {
  let closestItem: string | null = null;
  let closestDistance = Infinity;

  outlinePageMap.forEach((itemPage, itemKey) => {
    if (itemPage <= currentPage) {
      const distance = currentPage - itemPage;
      if (distance < closestDistance) {
        closestDistance = distance;
        closestItem = itemKey;
      }
    }
  });

  return closestItem;
}

/**
 * 创建 PDF 文档与页面虚拟化控制器（框架无关，不直接依赖 pdfjs-dist）：
 * 负责文档加载代次管理、IntersectionObserver 视口懒渲染、高清 Canvas 绘制、大纲映射与资源释放。
 */
export function createPdfDocumentController(
  deps: PdfDocumentControllerDeps,
): PdfDocumentController {
  const {
    pdfjsLib,
    prepareWorker,
    getDocumentOptions,
    classPrefix,
    sizeElementToViewport = false,
    getTranslator,
    reporter,
  } = deps;

  let state: PdfDocumentState = {
    zoom: 1,
    currentPage: 1,
    numPages: 0,
    showOutline: false,
    error: null,
    loading: true,
    initialPageReady: false,
    outline: [],
    activeOutlineItem: null,
  };

  let pdfDoc: PdfDocumentProxyLike | null = null;
  let loadGeneration = 0;
  let scrollContainer: HTMLElement | null = null;
  let observer: IntersectionObserver | null = null;
  let zoomTimer: ReturnType<typeof setTimeout> | null = null;
  let outlineCloseTimer: ReturnType<typeof setTimeout> | null = null;
  const pageStates = new Map<number, PageState>();
  const outlinePageMap = new Map<string, number>();
  const listeners = new Set<(next: Readonly<PdfDocumentState>) => void>();

  const setState = (patch: Partial<PdfDocumentState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener(state));
  };

  const updateActiveOutlineByPage = (page: number) => {
    if (outlinePageMap.size === 0) return;
    const closest = findActiveOutlineKey(outlinePageMap, page);
    if (closest !== state.activeOutlineItem) {
      setState({ activeOutlineItem: closest });
    }
  };

  const clearPageCanvas = (pageNumber: number) => {
    const pageState = pageStates.get(pageNumber);
    if (!pageState) return;

    if (pageState.renderTask) {
      pageState.renderTask.cancel();
      pageState.renderTask = null;
    }

    const canvas = pageState.element.querySelector('canvas');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      canvas.remove();
    }

    pageState.element.innerHTML = '';
    pageState.rendered = false;
    pageState.rendering = false;
  };

  const renderPage = async (pageNumber: number, scale: number) => {
    const activeDoc = pdfDoc;
    if (!activeDoc) return;
    const pageState = pageStates.get(pageNumber);
    if (!pageState || pageState.rendering) return;

    pageState.rendering = true;
    try {
      const page = await activeDoc.getPage(pageNumber);
      if (pdfDoc !== activeDoc) return;
      const viewport = page.getViewport({ scale });
      const outputScale = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

      if (sizeElementToViewport) {
        pageState.element.style.width = `${viewport.width}px`;
        pageState.element.style.maxWidth = '100%';
      }
      pageState.element.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
      pageState.element.style.minHeight = '0';

      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width * outputScale);
      canvas.height = Math.ceil(viewport.height * outputScale);
      canvas.style.width = sizeElementToViewport ? '100%' : `${viewport.width}px`;
      canvas.style.maxWidth = '100%';
      canvas.style.height = 'auto';
      canvas.style.borderRadius = '0';
      canvas.style.display = 'block';

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const renderTask = page.render({
        canvasContext: ctx,
        viewport,
        transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
      });
      pageState.renderTask = renderTask;
      await renderTask.promise;
      if (pdfDoc !== activeDoc) return;

      pageState.element.innerHTML = '';
      pageState.element.appendChild(canvas);
      pageState.rendered = true;

      if (pageNumber === 1) {
        if (!state.initialPageReady) {
          setState({ initialPageReady: true });
        }
        reporter?.ready();
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name !== 'RenderingCancelledException') {
        const t = getTranslator();
        console.error(`${t('pdf.page_render_failed', { page: pageNumber })}:`, err);
        reporter?.error(err, 'render');
      }
    } finally {
      pageState.rendering = false;
      pageState.renderTask = null;
    }
  };

  const initPagePlaceholders = () => {
    if (!pdfDoc || !scrollContainer || state.numPages <= 0) return;
    const wrapper = scrollContainer.querySelector('.pdf-pages') as HTMLDivElement | null;
    if (!wrapper) return;

    pageStates.forEach((ps) => ps.renderTask?.cancel());
    wrapper.innerHTML = '';
    pageStates.clear();

    for (let i = 1; i <= state.numPages; i++) {
      const pageDiv = document.createElement('div');
      pageDiv.className = `${classPrefix}-pdf-page-placeholder ${classPrefix}-relative ${classPrefix}-flex ${classPrefix}-justify-center`;
      pageDiv.setAttribute('data-page-number', String(i));
      wrapper.appendChild(pageDiv);

      pageStates.set(i, {
        element: pageDiv,
        rendered: false,
        rendering: false,
        renderTask: null,
      });

      observer?.observe(pageDiv);
    }
  };

  const handleScroll = () => {
    if (!scrollContainer || pageStates.size === 0) return;

    const scrollTop = scrollContainer.scrollTop;
    const containerHeight = scrollContainer.clientHeight;
    const scrollCenter = scrollTop + containerHeight / 2;
    const containerRect = scrollContainer.getBoundingClientRect();

    let currentVisiblePage = 1;
    let minDistance = Infinity;

    pageStates.forEach((ps, pageNumber) => {
      const rect = ps.element.getBoundingClientRect();
      const pageCenter = rect.top - containerRect.top + rect.height / 2 + scrollTop;
      const distance = Math.abs(scrollCenter - pageCenter);
      if (distance < minDistance) {
        minDistance = distance;
        currentVisiblePage = pageNumber;
      }
    });

    if (currentVisiblePage !== state.currentPage) {
      const nextOutline =
        outlinePageMap.size > 0
          ? findActiveOutlineKey(outlinePageMap, currentVisiblePage)
          : state.activeOutlineItem;
      setState({
        currentPage: currentVisiblePage,
        ...(nextOutline !== state.activeOutlineItem ? { activeOutlineItem: nextOutline } : {}),
      });
    }
  };

  const scheduleZoomRerender = () => {
    if (zoomTimer) clearTimeout(zoomTimer);
    zoomTimer = setTimeout(() => {
      zoomTimer = null;
      pageStates.forEach((ps, pageNumber) => {
        if (ps.rendered) {
          clearPageCanvas(pageNumber);
        }
      });
      if (observer && scrollContainer) {
        pageStates.forEach((ps) => {
          observer?.unobserve(ps.element);
          observer?.observe(ps.element);
        });
      }
    }, 150);
  };

  const resolvePageNumber = async (
    doc: PdfDocumentProxyLike,
    dest: unknown,
  ): Promise<number | null> => {
    if (typeof dest === 'string') {
      const namedDest = await doc.getDestination?.(dest);
      if (Array.isArray(namedDest) && namedDest[0] && typeof namedDest[0] === 'object') {
        const idx = await doc.getPageIndex?.(namedDest[0]);
        return idx != null ? idx + 1 : null;
      }
      return null;
    }
    if (Array.isArray(dest) && dest[0] && typeof dest[0] === 'object') {
      const idx = await doc.getPageIndex?.(dest[0]);
      return idx != null ? idx + 1 : null;
    }
    return null;
  };

  const buildOutlinePageMap = async (
    items: PdfOutlineItem[],
    doc: PdfDocumentProxyLike,
    isCurrent: () => boolean,
    depth = 0,
  ) => {
    for (let i = 0; i < items.length; i++) {
      if (!isCurrent()) return;
      const item = items[i];
      const itemKey = `${item.title}-${i}-${depth}`;

      try {
        const pageNumber = await resolvePageNumber(doc, item.dest);
        if (!isCurrent()) return;
        if (pageNumber !== null && pageNumber > 0) {
          outlinePageMap.set(itemKey, pageNumber);
        }
        if (item.items && item.items.length > 0) {
          await buildOutlinePageMap(item.items, doc, isCurrent, depth + 1);
        }
      } catch {
        // 静默失败，某些大纲项可能无法映射到页码
      }
    }
  };

  const teardownDoc = () => {
    pageStates.forEach((ps) => ps.renderTask?.cancel());
    pageStates.clear();
    scrollContainer?.querySelector('.pdf-pages')?.replaceChildren();

    if (pdfDoc) {
      try {
        pdfDoc.destroy();
      } catch {
        // ignore
      }
      pdfDoc = null;
    }
  };

  const unmount = () => {
    if (zoomTimer) {
      clearTimeout(zoomTimer);
      zoomTimer = null;
    }
    if (outlineCloseTimer) {
      clearTimeout(outlineCloseTimer);
      outlineCloseTimer = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (scrollContainer) {
      scrollContainer.removeEventListener('scroll', handleScroll);
      scrollContainer = null;
    }
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    mount(el) {
      if (scrollContainer === el) return;
      unmount();
      scrollContainer = el;
      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            const pageNumber = Number(entry.target.getAttribute('data-page-number'));
            if (!pageNumber) return;
            if (entry.isIntersecting) {
              void renderPage(pageNumber, state.zoom);
            } else {
              const ps = pageStates.get(pageNumber);
              if (ps?.rendered) {
                clearPageCanvas(pageNumber);
              }
            }
          });
        },
        {
          root: el,
          rootMargin: '500px 0px',
          threshold: 0,
        },
      );
      el.addEventListener('scroll', handleScroll);

      if (pdfDoc && state.numPages > 0) {
        initPagePlaceholders();
      }
    },
    unmount,
    syncPlaceholders() {
      if (pageStates.size > 0) return;
      initPagePlaceholders();
    },
    async load(url) {
      if (!url) return;
      reporter?.begin(url);
      const gen = ++loadGeneration;
      const isCurrent = () => gen === loadGeneration;

      outlinePageMap.clear();
      teardownDoc();
      setState({
        error: null,
        loading: true,
        initialPageReady: false,
        numPages: 0,
        currentPage: 1,
        outline: [],
        activeOutlineItem: null,
      });

      try {
        await prepareWorker();
        if (!isCurrent()) return;

        const loadingTask = pdfjsLib.getDocument({
          url,
          ...(getDocumentOptions?.() ?? {}),
        });
        const loadedDoc = (await loadingTask.promise) as PdfDocumentProxyLike;
        if (!isCurrent()) {
          try {
            loadedDoc.destroy();
          } catch {
            // ignore
          }
          return;
        }

        pdfDoc = loadedDoc;
        setState({
          numPages: loadedDoc.numPages,
          currentPage: 1,
        });

        queueMicrotask(() => {
          if (isCurrent()) initPagePlaceholders();
        });

        try {
          const outlineData = await loadedDoc.getOutline();
          if (!isCurrent()) return;
          if (outlineData && outlineData.length > 0) {
            setState({ outline: outlineData });
            outlinePageMap.clear();
            await buildOutlinePageMap(outlineData, loadedDoc, isCurrent);
            if (!isCurrent()) return;
            updateActiveOutlineByPage(state.currentPage);
          }
        } catch (err) {
          if (isCurrent()) {
            const t = getTranslator();
            console.warn(`${t('pdf.outline_failed')}:`, err);
          }
        }

        if (!isCurrent()) return;
        setState({ loading: false });
      } catch (err) {
        if (!isCurrent()) return;
        const t = getTranslator();
        console.error(`${t('pdf.load_failed')}:`, err);
        setState({
          error: t('pdf.load_failed'),
          loading: false,
        });
        reporter?.error(err);
      }
    },
    zoomIn() {
      const next = Math.min(state.zoom + PDF_ZOOM_STEP, PDF_MAX_ZOOM);
      if (next === state.zoom) return;
      setState({ zoom: next });
      scheduleZoomRerender();
    },
    zoomOut() {
      const next = Math.max(state.zoom - PDF_ZOOM_STEP, PDF_MIN_ZOOM);
      if (next === state.zoom) return;
      setState({ zoom: next });
      scheduleZoomRerender();
    },
    resetZoom() {
      if (state.zoom === 1) return;
      setState({ zoom: 1 });
      scheduleZoomRerender();
    },
    prevPage() {
      if (!scrollContainer) return;
      const pages = scrollContainer.querySelectorAll('[data-page-number]');
      const targetPage = pages[Math.max(0, state.currentPage - 2)];
      targetPage?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    nextPage() {
      if (!scrollContainer) return;
      const pages = scrollContainer.querySelectorAll('[data-page-number]');
      const targetPage = pages[Math.min(pages.length - 1, state.currentPage)];
      targetPage?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    toggleOutline() {
      setState({ showOutline: !state.showOutline });
    },
    setShowOutline(open) {
      setState({ showOutline: open });
    },
    async jumpToOutline(dest, itemKey, autoCloseMs = 300) {
      if (!pdfDoc || !scrollContainer) return;
      try {
        const pageNumber = await resolvePageNumber(pdfDoc, dest);
        if (!pageNumber || pageNumber < 1) return;

        setState({ activeOutlineItem: itemKey });

        const pages = scrollContainer.querySelectorAll('[data-page-number]');
        const targetPage = pages[pageNumber - 1];
        targetPage?.scrollIntoView({ behavior: 'smooth', block: 'start' });

        if (autoCloseMs > 0) {
          if (outlineCloseTimer) clearTimeout(outlineCloseTimer);
          outlineCloseTimer = setTimeout(() => {
            outlineCloseTimer = null;
            setState({ showOutline: false });
          }, autoCloseMs);
        }
      } catch (err) {
        const t = getTranslator();
        console.error(`${t('pdf.outline_jump_failed')}:`, err);
      }
    },
    dispose() {
      loadGeneration += 1;
      teardownDoc();
      unmount();
      listeners.clear();
    },
  };
}
