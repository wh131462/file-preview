import {
  PreviewError,
  IMAGE_MAX_ZOOM,
  IMAGE_MIN_ZOOM,
  createImageDecodeController,
  createImageViewportController,
  formatFileSize,
  getImageTransformCss,
  type PreviewFile,
} from '@eternalheart/file-preview-core';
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
import { ZoomIn, ZoomOut, RotateCw, RotateCcw, Scan, RefreshCw } from 'lucide-react';
import { useTranslator } from '../../i18n/LocaleContext';
import { useFetcher } from '../../RequestContext';
import { usePreviewEvents } from '../../PreviewEventsContext';
import { RendererError } from '../RendererError';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';

const OriginalSizeIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <text x="12" y="17.5" textAnchor="middle" fontSize="20" fontWeight="bold" fill="currentColor" stroke="none">
      1:1
    </text>
  </svg>
);

export interface ImageRendererHandle extends RendererHandle {
  fitToWidth: () => void;
  resetView: () => void;
}

interface ImageRendererProps {
  url: string;
  fileSize?: number;
  file?: PreviewFile | File;
}

export const ImageRenderer = forwardRef<ImageRendererHandle, ImageRendererProps>(({
  url,
  fileSize,
  file,
}, ref) => {
  const t = useTranslator();
  const fetcher = useFetcher();
  const reporter = usePreviewEvents();

  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const imgRef = useRef<HTMLImageElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const tRef = useRef(t);
  tRef.current = t;
  const reporterRef = useRef(reporter);
  reporterRef.current = reporter;

  const viewportCtrl = useMemo(
    () => createImageViewportController({ resetRotationOnFit: true }),
    [],
  );
  const decodeCtrl = useMemo(
    () =>
      createImageDecodeController({
        getFetcher: () => fetcherRef.current,
        getTranslator: () => tRef.current,
        reporter: {
          begin: (u) => reporterRef.current.begin(u),
          error: (err, stage) => reporterRef.current.error(err, stage),
          ready: () => reporterRef.current.ready(),
        },
      }),
    [],
  );

  const viewport = useSyncExternalStore(
    viewportCtrl.subscribe,
    viewportCtrl.getState,
    viewportCtrl.getState,
  );
  const decodeState = useSyncExternalStore(
    decodeCtrl.subscribe,
    decodeCtrl.getState,
    decodeCtrl.getState,
  );

  // StrictMode 会 mount→cleanup→mount：延后一拍再释放，真实卸载时再 dispose
  const mountCountRef = useRef(0);
  useEffect(() => {
    mountCountRef.current += 1;
    return () => {
      mountCountRef.current -= 1;
      if (mountCountRef.current > 0) return;
      setTimeout(() => {
        if (mountCountRef.current === 0) decodeCtrl.dispose();
      }, 0);
    };
  }, [decodeCtrl]);

  // 事件发射器：用于通知主组件工具栏状态变化
  const listenersRef = useRef<Set<() => void>>(new Set());
  const notifyToolbarChange = useCallback(() => {
    listenersRef.current.forEach((listener) => listener());
  }, []);

  useEffect(() => {
    notifyToolbarChange();
  }, [viewport.zoom, viewport.rotation, t, notifyToolbarChange]);

  // 解码逻辑：检测格式并按需解码
  useEffect(() => {
    let cancelled = false;

    setLoaded(false);
    setError(null);
    viewportCtrl.resetForNewImage();

    // StrictMode 的首次 cleanup 会在微任务前执行，避免重复解码。
    Promise.resolve().then(() => {
      if (!cancelled) {
        void decodeCtrl.load(url, file);
      }
    });

    return () => {
      cancelled = true;
      decodeCtrl.cancel();
    };
  }, [url, file, decodeCtrl, viewportCtrl]);

  // 滚轮与触屏事件监听
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    return viewportCtrl.bindContainer(container);
  }, [viewportCtrl]);

  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    setLoaded(true);
    const img = e.currentTarget;
    viewportCtrl.setNaturalSize(img.naturalWidth, img.naturalHeight, containerRef.current);
    reporter.ready();
  };

  const handleError = () => {
    setError(t('image.load_failed'));
    setLoaded(true);
    reporter.error(new PreviewError('image.load_failed'), 'request');
  };

  const handleFitToWidth = useCallback(() => {
    viewportCtrl.fitToContainer(containerRef.current);
  }, [viewportCtrl]);

  const handleOriginalSize = useCallback(() => {
    viewportCtrl.originalSize();
  }, [viewportCtrl]);

  const handleReset = useCallback(() => {
    viewportCtrl.fitToContainer(containerRef.current);
  }, [viewportCtrl]);

  // 工具栏配置
  const getToolbarGroups = useCallback((): ToolbarGroup[] => [
    {
      items: [
        {
          type: 'button',
          icon: <ZoomOut className="rfp-w-4 rfp-h-4" />,
          tooltip: t('toolbar.zoom_out'),
          action: () => viewportCtrl.zoomOut(),
          disabled: viewport.zoom <= IMAGE_MIN_ZOOM,
        },
        { type: 'text', content: `${Math.round(viewport.zoom * 100)}%`, minWidth: '3rem' },
        {
          type: 'button',
          icon: <ZoomIn className="rfp-w-4 rfp-h-4" />,
          tooltip: t('toolbar.zoom_in'),
          action: () => viewportCtrl.zoomIn(),
          disabled: viewport.zoom >= IMAGE_MAX_ZOOM,
        },
      ],
    },
    {
      items: [
        { type: 'button', icon: <Scan className="rfp-w-4 rfp-h-4" />, tooltip: t('toolbar.fit_to_window'), action: handleFitToWidth },
        { type: 'button', icon: <OriginalSizeIcon className="rfp-w-4 rfp-h-4" />, tooltip: t('toolbar.original_size'), action: handleOriginalSize },
      ],
    },
    {
      items: [
        { type: 'button', icon: <RotateCcw className="rfp-w-4 rfp-h-4" />, tooltip: t('toolbar.rotate_left'), action: () => viewportCtrl.rotateLeft() },
        { type: 'button', icon: <RotateCw className="rfp-w-4 rfp-h-4" />, tooltip: t('toolbar.rotate_right'), action: () => viewportCtrl.rotateRight() },
      ],
    },
    {
      items: [
        { type: 'button', icon: <RefreshCw className="rfp-w-4 rfp-h-4" />, tooltip: t('toolbar.reset'), action: handleReset },
      ],
    },
  ], [viewport.zoom, t, viewportCtrl, handleFitToWidth, handleOriginalSize, handleReset]);

  useImperativeHandle(ref, () => ({
    getToolbarGroups,
    onToolbarChange: (listener: () => void) => {
      listenersRef.current.add(listener);
      return () => listenersRef.current.delete(listener);
    },
    fitToWidth: handleFitToWidth,
    resetView: handleReset,
  }), [getToolbarGroups, handleFitToWidth, handleReset]);

  const { imageSrc, decoding, decodeProgress, decodeError, currentPage, totalPages } = decodeState;

  return (
    <div
      ref={containerRef}
      className="rfp-relative rfp-flex rfp-items-center rfp-justify-center rfp-w-full rfp-h-full rfp-overflow-hidden"
      onMouseDown={(e) => viewportCtrl.handleMouseDown(e)}
      onMouseMove={(e) => viewportCtrl.handleMouseMove(e, containerRef.current)}
      onMouseUp={() => viewportCtrl.handleMouseUp()}
      onMouseLeave={() => viewportCtrl.handleMouseUp()}
      style={{ cursor: viewport.isDragging ? 'grabbing' : 'grab', touchAction: 'none' }}
    >
      {/* 解码中 */}
      {decoding && (
        <div className="rfp-absolute rfp-inset-0 rfp-renderer-loading rfp-bg-surface-1/80 rfp-z-10">
          <div className="rfp-renderer-loading-content">
            <div className="rfp-renderer-spinner" />
            <p className="rfp-renderer-loading-text">
              {t('image.decoding')} {decodeProgress > 0 && `${Math.round(decodeProgress)}%`}
            </p>
          </div>
        </div>
      )}

      {/* 解码错误 */}
      {decodeError && (
        <div className="rfp-absolute rfp-inset-0 rfp-flex rfp-items-center rfp-justify-center rfp-bg-surface-1/80 rfp-z-10">
          <RendererError message={t('image.decode_failed')} detail={decodeError} />
        </div>
      )}

      {!loaded && !error && !decoding && !decodeError && (
        <div className="rfp-renderer-loading">
          <div className="rfp-renderer-loading-content">
            <div className="rfp-renderer-spinner" />
            <span className="rfp-renderer-loading-text">{t('common.loading')}</span>
          </div>
        </div>
      )}

      {error && (
        <RendererError message={error} />
      )}

      {imageSrc && (
        <img
          ref={imgRef}
          src={imageSrc}
          alt="Preview"
          className={`rfp-max-w-none rfp-select-none ${!loaded || error || decodeError ? 'rfp-hidden' : ''}`}
          style={{
            transform: getImageTransformCss(viewport),
            transformOrigin: 'center',
            transition: viewport.isDragging ? 'none' : 'transform 0.3s ease-out',
          }}
          onLoad={handleLoad}
          onError={handleError}
          onDoubleClick={() => viewportCtrl.doubleClick()}
          draggable={false}
        />
      )}

      {/* 右下角分辨率 */}
      {loaded && !error && viewport.naturalSize.width > 0 && (
        <div className="rfp-absolute rfp-bottom-2 rfp-right-3 rfp-text-[10px] rfp-text-fg-disabled hover:rfp-text-fg-secondary rfp-transition-colors rfp-pointer-events-auto rfp-select-none rfp-cursor-default">
          {viewport.naturalSize.width} × {viewport.naturalSize.height}{fileSize != null && ` · ${formatFileSize(fileSize)}`}
        </div>
      )}

      {/* 多页 TIFF 翻页器 */}
      {totalPages > 1 && (
        <div className="rfp-absolute rfp-bottom-2 rfp-left-1/2 -rfp-translate-x-1/2 rfp-flex rfp-items-center rfp-gap-2 rfp-px-3 rfp-py-1.5 rfp-bg-surface-toolbar rfp-border rfp-border-line rfp-rounded-lg rfp-text-sm rfp-text-fg-primary rfp-shadow-md">
          <button
            type="button"
            onClick={() => void decodeCtrl.goToPage(currentPage - 1)}
            disabled={currentPage <= 1 || decoding}
            className="rfp-px-2 rfp-py-0.5 rfp-rounded hover:rfp-bg-surface-nav-hover disabled:rfp-opacity-40 disabled:rfp-cursor-not-allowed"
          >
            {t('toolbar.prev_page')}
          </button>
          <span className="rfp-text-fg-secondary rfp-tabular-nums">
            {currentPage} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => void decodeCtrl.goToPage(currentPage + 1)}
            disabled={currentPage >= totalPages || decoding}
            className="rfp-px-2 rfp-py-0.5 rfp-rounded hover:rfp-bg-surface-nav-hover disabled:rfp-opacity-40 disabled:rfp-cursor-not-allowed"
          >
            {t('toolbar.next_page')}
          </button>
        </div>
      )}
    </div>
  );
});
