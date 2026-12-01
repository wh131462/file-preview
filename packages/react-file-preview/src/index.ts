// 导入样式
import './index.css';

// 导入版本号
import packageJson from '../package.json';

// 导出版本号
export const VERSION = packageJson.version;

// 导出主组件
export { FilePreviewModal } from './FilePreviewModal';
export { FilePreviewEmbed } from './FilePreviewEmbed';
export { FilePreviewContent } from './FilePreviewContent';
export type {
  PreviewErrorHandler,
  PreviewErrorPayloadHandler,
  PreviewLegacyErrorHandler,
} from './FilePreviewContent';

// 导出类型定义
export type {
  PreviewFile,
  PreviewFileLink,
  PreviewFileInput,
  FileType,
  ToolbarAction,
  PreviewState,
  CustomRenderer,
  CustomRendererContext,
  CustomRendererEventPayload,
  RequestHandler,
  RequestInitFactory,
  RequestOptions,
  Fetcher,
  ShouldFetchAsBlob,
  FileContent,
  FileLoader,
} from './types';

// 导出工具函数和常量
export { normalizeFile, normalizeFiles } from './utils/fileNormalizer';
export { SUPPORTED_FILE_TYPES, PreviewRequestError, withHeaders } from '@eternalheart/file-preview-core';

// 导出 PDF.js 配置函数和类型
export { configurePdfjs, pdfjs } from './utils/pdfConfig';
export type { PdfConfigOptions } from './utils/pdfConfig';

// 导出预览事件类型
export type {
  PreviewErrorStage,
  PreviewErrorPayload,
  PreviewRenderedPayload,
  PreviewReporter,
} from '@eternalheart/file-preview-core';

// 导出渲染器事件桥类型（on / onAny / getState / getNativeInstance / getController）
export type {
  RendererId,
  RendererEvent,
  RendererEventSource,
  NativeInstanceChange,
  SubscribeOptions,
  AttachContext,
  RendererBridgeSpec,
  RendererAttachHook,
  RendererHooks,
  RendererProps,
  RendererController,
  XlsxSheetState,
  XlsxController,
  PreviewRendererAccessor,
} from '@eternalheart/file-preview-core';

// 导出事件通道钩子（自定义渲染器可复用内置上报能力）
export { usePreviewEvents } from './PreviewEventsContext';

// 导出 i18n 国际化
export { LocaleProvider, useTranslator, useLocale } from './i18n/LocaleContext';
export type { LocaleProviderProps, LocaleContextValue } from './i18n/LocaleContext';
export type {
  Locale,
  Messages,
  MessageKey,
  Translator,
  TranslateParams,
  CreateTranslatorOptions,
  Theme,
  EmptyHintMode,
} from '@eternalheart/file-preview-core';
