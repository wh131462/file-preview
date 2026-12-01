import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { PreviewFileInput, CustomRenderer } from './types';
import { FilePreviewContent } from './FilePreviewContent';
import type { PreviewErrorHandler } from './FilePreviewContent';
import { useThemeMode } from './hooks';
import type { EmptyHintMode, Locale, Messages, Theme, CustomRendererEventPayload, PreviewFile, RequestHandler, RequestInitFactory, ShouldFetchAsBlob, FileLoader, PreviewRenderedPayload, PreviewRendererAccessor, RendererEvent, RendererHooks, RendererProps } from '@eternalheart/file-preview-core';
import { createAccessorProxy } from './RendererBridgeContext';

interface FilePreviewModalProps {
  files: PreviewFileInput[];
  currentIndex: number;
  isOpen: boolean;
  onClose: () => void;
  onNavigate?: (index: number) => void;
  customRenderers?: CustomRenderer[];
  /** 国际化语言，默认 'en-US' */
  locale?: Locale;
  /** 用户自定义翻译字典 */
  messages?: Partial<Record<Locale, Partial<Messages>>>;
  /** 无头模式：隐藏工具栏和导航箭头 */
  headless?: boolean;
  /** 主题模式，默认 'dark' */
  theme?: Theme;
  /** 自定义渲染器派发的事件出口 */
  onCustomEvent?: (event: CustomRendererEventPayload) => void;
  /** 统一取数入口：鉴权 / 签名场景下由宿主决定文件怎么取 */
  loadFile?: FileLoader;
  /** @deprecated 将在 1.8.0 移除；请改用 `loadFile` */
  requestInit?: RequestInitFactory;
  /** @deprecated 将在 1.8.0 移除；请改用 `loadFile` */
  requestHandler?: RequestHandler;
  /** @deprecated 将在 1.8.0 移除；请改用 `loadFile` */
  shouldFetchAsBlob?: ShouldFetchAsBlob;
  /** 自定义下载回调；不传时库内默认通过 fetcher 拉 Blob 触发下载 */
  onDownload?: (file: PreviewFile) => void | Promise<void>;
  /** 是否显示关闭按钮，默认根据 mode 决定（modal: true） */
  showClose?: boolean;
  /** 是否显示下载按钮，默认 true */
  showDownload?: boolean;
  /** 是否显示文件导航箭头，默认 true */
  showNavigation?: boolean;
  /** 是否循环导航文件，默认 false */
  loopNavigation?: boolean;
  /** 空内容提示策略，默认 'auto'（文本类空白、结构化类型提示） */
  emptyHint?: EmptyHintMode;
  /** 加载/渲染失败回调：每次加载最多触发一次，payload 已补全 file/index/stage（兼容旧版渲染错误签名） */
  onError?: PreviewErrorHandler;
  /** 首屏内容可交互回调：每次加载最多触发一次，payload 含 file/index/fileType/耗时 */
  onRendered?: (payload: PreviewRenderedPayload) => void;
  /** 按渲染器传入的受控参数，如 `{ xlsx: { activeSheetName: 'Sheet2' } }` */
  rendererProps?: RendererProps;
  /** 按渲染器追加事件挂载逻辑 */
  rendererHooks?: RendererHooks;
  /** 渲染器事件出口 */
  onRendererEvent?: (event: RendererEvent) => void;
}

export const FilePreviewModal = forwardRef<PreviewRendererAccessor, FilePreviewModalProps>(({
  files,
  currentIndex,
  isOpen,
  onClose,
  onNavigate,
  customRenderers = [],
  locale,
  messages,
  headless,
  theme = 'dark',
  onCustomEvent,
  loadFile,
  requestInit,
  requestHandler,
  shouldFetchAsBlob,
  onDownload,
  showClose,
  showDownload,
  showNavigation,
  loopNavigation,
  emptyHint,
  onError,
  onRendered,
  rendererProps,
  rendererHooks,
  onRendererEvent,
}, ref) => {
  const resolvedTheme = useThemeMode(theme);

  // 渲染器访问接口转发：ref 用法与 Content 一致
  const contentRef = useRef<PreviewRendererAccessor | null>(null);
  const accessorProxy = useMemo(() => createAccessorProxy(() => contentRef.current), []);
  useImperativeHandle(ref, () => accessorProxy, [accessorProxy]);

  // 锁定 body 滚动
  useEffect(() => {
    if (isOpen) {
      const originalOverflow = document.body.style.overflow;
      const originalPaddingRight = document.body.style.paddingRight;

      const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

      document.body.style.overflow = 'hidden';
      if (scrollbarWidth > 0) {
        document.body.style.paddingRight = `${scrollbarWidth}px`;
      }

      return () => {
        document.body.style.overflow = originalOverflow;
        document.body.style.paddingRight = originalPaddingRight;
      };
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const modalContent = (
    <div className="rfp-root" data-theme={resolvedTheme}>
      <div
        className="rfp-fixed rfp-inset-0 rfp-z-[9999] rfp-flex rfp-items-center rfp-justify-center rfp-backdrop-blur-md rfp-overflow-hidden rfp-bg-surface-overlay"
        onClick={onClose}
        onWheel={(e) => e.stopPropagation()}
      >
        <div
          className="rfp-relative rfp-w-full rfp-h-full"
          onClick={(e) => e.stopPropagation()}
        >
          <FilePreviewContent
            ref={contentRef}
            mode="modal"
            files={files}
            currentIndex={currentIndex}
            onClose={onClose}
            onNavigate={onNavigate}
            customRenderers={customRenderers}
            locale={locale}
            messages={messages}
            headless={headless}
            theme={theme}
            onCustomEvent={onCustomEvent}
            loadFile={loadFile}
            requestInit={requestInit}
            requestHandler={requestHandler}
            shouldFetchAsBlob={shouldFetchAsBlob}
            onDownload={onDownload}
            onError={onError}
            onRendered={onRendered}
            rendererProps={rendererProps}
            rendererHooks={rendererHooks}
            onRendererEvent={onRendererEvent}
            showClose={showClose}
            showDownload={showDownload}
            showNavigation={showNavigation}
            loopNavigation={loopNavigation}
            emptyHint={emptyHint}
          />
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
});
