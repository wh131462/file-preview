import {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  useImperativeHandle,
  useSyncExternalStore,
  forwardRef,
} from 'react';
import { useTranslator } from '../../i18n/LocaleContext';
import { usePreviewEvents } from '../../PreviewEventsContext';
import { RendererError } from '../RendererError';
import { X, ZoomIn, ZoomOut, ChevronLeft, ChevronRight, Menu, RefreshCw } from 'lucide-react';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';
// @ts-ignore - pdfjs-dist 类型路径
// Electron 环境使用 legacy 构建版本以避免 Web Streams API 兼容性问题
// 参考: https://github.com/mozilla/pdf.js/issues/16214
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  configurePdfWorker,
  createPdfDocumentController,
  getPdfDocumentOptions,
  installUint8ArrayHexBase64Polyfill,
  type PdfJsLike,
  type PdfOutlineItem,
} from '@eternalheart/file-preview-core';

// 立即安装 Uint8Array hex/base64 polyfill。
// pdfjs 6.x 依赖 ES2025 的 Uint8Array.prototype.toHex/toBase64/fromBase64 等方法，
// 其 legacy 构建自带的 core-js polyfill 在 webpack/umi 二次打包时可能被 tree-shake，
// 导致 `TypeError: a.toHex is not a function`。此处主动安装（运行时调用，无法被消除）。
installUint8ArrayHexBase64Polyfill();

/**
 * 准备 PDF worker。
 *
 * - 浏览器环境：使用 CDN 上的 legacy worker（独立 worker 线程，自带 polyfill，性能好）。
 * - Electron 环境：worker 运行在缺少 Uint8Array hex/base64 polyfill 的独立作用域，
 *   会抛 `toHex is not a function`。此处将 worker 模块挂到 `globalThis.pdfjsWorker`，
 *   强制 pdfjs 在主线程执行 worker 逻辑（见 pdf.mjs PDFWorker#initialize），
 *   从而复用主线程已安装的 polyfill，并彻底绕开 CDN / worker 作用域问题。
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

export interface PdfRendererHandle extends RendererHandle {
  // 可选的公开方法
}

interface PdfRendererProps {
  url: string;
}

export const PdfRenderer = forwardRef<PdfRendererHandle, PdfRendererProps>(({
  url,
}, ref) => {
  const t = useTranslator();
  const reporter = usePreviewEvents();

  const [, setMountTick] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const reporterRef = useRef(reporter);
  reporterRef.current = reporter;

  const pdfCtrl = useMemo(
    () =>
      createPdfDocumentController({
        pdfjsLib: pdfjsLib as unknown as PdfJsLike,
        prepareWorker: preparePdfWorker,
        getDocumentOptions: getPdfDocumentOptions,
        classPrefix: 'rfp',
        getTranslator: () => tRef.current,
        reporter: {
          begin: (u) => reporterRef.current.begin(u),
          error: (err, stage) => reporterRef.current.error(err, stage),
          ready: () => reporterRef.current.ready(),
        },
      }),
    [],
  );

  const pdfState = useSyncExternalStore(
    pdfCtrl.subscribe,
    pdfCtrl.getState,
    pdfCtrl.getState,
  );

  // StrictMode 会 mount→cleanup→mount：延后一拍再释放，真实卸载时再 dispose
  const mountCountRef = useRef(0);
  useEffect(() => {
    mountCountRef.current += 1;
    setMountTick((v) => v + 1);
    return () => {
      mountCountRef.current -= 1;
      if (mountCountRef.current > 0) return;
      setTimeout(() => {
        if (mountCountRef.current === 0) pdfCtrl.dispose();
      }, 0);
    };
  }, [pdfCtrl]);

  // 挂载滚动容器与 IntersectionObserver
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    pdfCtrl.mount(el);
    return () => pdfCtrl.unmount();
  }, [pdfCtrl]);

  // 监听 URL 变化加载文档
  useEffect(() => {
    if (url) {
      void pdfCtrl.load(url);
    }
  }, [url, pdfCtrl]);

  // 错误恢复后 .pdf-pages 重新挂载时补初始化占位符
  useEffect(() => {
    if (pdfState.numPages > 0 && !pdfState.error) {
      pdfCtrl.syncPlaceholders();
    }
  }, [pdfState.numPages, pdfState.error, pdfCtrl]);

  // 事件发射器：用于通知主组件工具栏状态变化
  const listenersRef = useRef<Set<() => void>>(new Set());
  const notifyToolbarChange = useCallback(() => {
    listenersRef.current.forEach((listener) => listener());
  }, []);

  useEffect(() => {
    notifyToolbarChange();
  }, [
    pdfState.zoom,
    pdfState.currentPage,
    pdfState.numPages,
    pdfState.showOutline,
    pdfState.outline.length,
    t,
    notifyToolbarChange,
  ]);

  const handleToggleOutline = useCallback(() => {
    pdfCtrl.toggleOutline();
  }, [pdfCtrl]);

  // 渲染大纲项
  const renderOutlineItems = (items: PdfOutlineItem[], depth = 0): React.ReactNode => {
    return (
      <ul style={{ marginLeft: depth > 0 ? 16 : 0 }}>
        {items.map((item, i) => {
          const itemKey = `${item.title}-${i}-${depth}`;
          const isActive = pdfState.activeOutlineItem === itemKey;
          return (
            <li key={itemKey}>
              <button
                onClick={() => void pdfCtrl.jumpToOutline(item.dest, itemKey, 300)}
                className={`rfp-w-full rfp-text-left rfp-py-2 rfp-px-3 rfp-text-sm rfp-rounded rfp-transition-all rfp-truncate ${
                  isActive
                    ? 'rfp-bg-surface-2 rfp-text-fg-primary rfp-font-medium'
                    : 'rfp-text-fg-secondary hover:rfp-text-fg-primary hover:rfp-bg-surface-2'
                }`}
                title={item.title}
              >
                {item.title}
              </button>
              {item.items && item.items.length > 0 && renderOutlineItems(item.items, depth + 1)}
            </li>
          );
        })}
      </ul>
    );
  };

  // 工具栏配置
  const getToolbarGroups = useCallback((): ToolbarGroup[] => {
    const groups: ToolbarGroup[] = [];

    if (pdfState.outline.length > 0) {
      groups.push({
        items: [
          {
            type: 'button',
            icon: <Menu className="rfp-w-4 rfp-h-4" />,
            tooltip: t('toolbar.outline'),
            action: handleToggleOutline,
            active: pdfState.showOutline,
          },
        ],
      });
    }

    groups.push({
      items: [
        {
          type: 'button',
          icon: <ChevronLeft className="rfp-w-4 rfp-h-4" />,
          tooltip: t('toolbar.prev_page'),
          action: () => pdfCtrl.prevPage(),
          disabled: pdfState.currentPage <= 1,
        },
        { type: 'text', content: `${pdfState.currentPage} / ${pdfState.numPages}`, minWidth: '4rem' },
        {
          type: 'button',
          icon: <ChevronRight className="rfp-w-4 rfp-h-4" />,
          tooltip: t('toolbar.next_page'),
          action: () => pdfCtrl.nextPage(),
          disabled: pdfState.currentPage >= pdfState.numPages,
        },
      ],
    });

    groups.push({
      items: [
        {
          type: 'button',
          icon: <ZoomOut className="rfp-w-4 rfp-h-4" />,
          tooltip: t('toolbar.zoom_out'),
          action: () => pdfCtrl.zoomOut(),
          disabled: pdfState.zoom <= PDF_MIN_ZOOM,
        },
        { type: 'text', content: `${Math.round(pdfState.zoom * 100)}%`, minWidth: '3rem' },
        {
          type: 'button',
          icon: <ZoomIn className="rfp-w-4 rfp-h-4" />,
          tooltip: t('toolbar.zoom_in'),
          action: () => pdfCtrl.zoomIn(),
          disabled: pdfState.zoom >= PDF_MAX_ZOOM,
        },
      ],
    });

    groups.push({
      items: [
        {
          type: 'button',
          icon: <RefreshCw className="rfp-w-4 rfp-h-4" />,
          tooltip: t('toolbar.reset'),
          action: () => pdfCtrl.resetZoom(),
        },
      ],
    });

    return groups;
  }, [
    pdfState.zoom,
    pdfState.currentPage,
    pdfState.numPages,
    pdfState.showOutline,
    pdfState.outline.length,
    t,
    pdfCtrl,
    handleToggleOutline,
  ]);

  useImperativeHandle(ref, () => ({
    getToolbarGroups,
    onToolbarChange: (listener: () => void) => {
      listenersRef.current.add(listener);
      return () => listenersRef.current.delete(listener);
    },
  }), [getToolbarGroups]);

  const { outline, showOutline, error, loading, initialPageReady } = pdfState;

  return (
    <div ref={containerRef} className="rfp-relative rfp-w-full rfp-h-full">
      {/* 大纲侧边栏 */}
      {outline.length > 0 && (
        <div
          className="rfp-absolute rfp-inset-0 rfp-z-20 rfp-flex rfp-transition-opacity rfp-duration-300"
          style={{
            opacity: showOutline ? 1 : 0,
            pointerEvents: showOutline ? 'auto' : 'none',
          }}
        >
          <div
            className="rfp-w-72 rfp-max-w-[80%] rfp-h-full rfp-bg-surface-overlay rfp-backdrop-blur-xl rfp-border-r rfp-border-line-weak rfp-flex rfp-flex-col rfp-shadow-2xl rfp-transition-transform rfp-duration-300"
            style={{ transform: showOutline ? 'translateX(0)' : 'translateX(-100%)' }}
          >
            <div className="rfp-flex rfp-items-center rfp-justify-between rfp-px-4 rfp-py-3 rfp-border-b rfp-border-line-weak rfp-flex-shrink-0">
              <span className="rfp-text-fg-primary rfp-font-medium rfp-text-sm">{t('toolbar.outline')}</span>
              <button
                onClick={() => pdfCtrl.setShowOutline(false)}
                className="rfp-text-fg-tertiary hover:rfp-text-fg-primary rfp-transition-colors"
              >
                <X className="rfp-w-4 rfp-h-4" />
              </button>
            </div>
            <div className="rfp-flex-1 rfp-overflow-y-auto rfp-py-4 rfp-px-1">
              {renderOutlineItems(outline)}
            </div>
          </div>
          <div
            className="rfp-flex-1 rfp-transition-opacity rfp-duration-300"
            onClick={() => pdfCtrl.setShowOutline(false)}
          />
        </div>
      )}

      <div
        ref={scrollContainerRef}
        className="rfp-pdf-container rfp-w-full rfp-h-full rfp-overflow-auto rfp-py-6 rfp-px-4"
      >
        {error && (
          <RendererError message={error} />
        )}

        {!error && (loading || !initialPageReady) && (
          <div className="rfp-renderer-loading">
            <div className="rfp-renderer-loading-content">
              <div className="rfp-renderer-spinner" />
              <span className="rfp-renderer-loading-text">{t('common.loading')}</span>
            </div>
          </div>
        )}

        {!error && (
          <div
            className="rfp-flex rfp-flex-col rfp-items-center"
            style={{ visibility: loading || !initialPageReady ? 'hidden' : 'visible' }}
          >
            <div className="pdf-pages rfp-flex rfp-flex-col rfp-gap-4" />
          </div>
        )}
      </div>
    </div>
  );
});
