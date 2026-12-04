// 导出类型定义
export type {
  PreviewFile,
  PreviewFileLink,
  PreviewFileInput,
  FileType,
  PreviewState,
  Theme,
  CustomRendererEventPayload,
  RequestHandler,
  RequestInitFactory,
  RequestOptions,
  Fetcher,
  FileContent,
  FileLoader,
} from './types';

// 导出常量
export { SUPPORTED_FILE_TYPES } from './types';

// 导出文件标准化工具
export {
  normalizeFile,
  normalizeFiles,
  getFileNameFromUrl,
  inferMimeType,
} from './utils/fileNormalizer';

// 导出预览模式工具（关闭按钮默认显隐判定等）
export { resolveShowClose } from './utils/previewMode';
export type { PreviewMode } from './utils/previewMode';

// 导出空内容判定与提示策略
export { isEmptyContent, resolveEmptyHint } from './utils/emptyState';
export type { EmptyHintMode, EmptyContentKind } from './utils/emptyState';

// 导出文件类型识别 / 格式化工具
export {
  getFileType,
  getLanguageFromFileName,
  getVideoMimeType,
  formatFileSize,
  formatTime,
} from './utils/fileType';

// 导出 CSV/TSV 解析
export { parseCsv, guessCsvDelimiter } from './utils/csvParser';
export type { CsvParseOptions, CsvParseResult } from './utils/csvParser';

// 导出文本编码工具
export { decodeText, decodeUtf8, fetchTextUtf8 } from './utils/textDecoder';
export type { FetchTextOptions } from './utils/textDecoder';

// 导出请求/鉴权工具
export {
  createFetcher,
  fetchAsBlobUrl,
  downloadFileWithFetcher,
  downloadPreviewFile,
  isInlineResourceUrl,
  resolveConsumableUrl,
  withHeaders,
} from './utils/request';
export type { DownloadPreviewFileOptions } from './utils/request';

// 导出预览事件（加载/渲染失败上报）
export {
  PreviewRequestError,
  resolveErrorStage,
  noopReporter,
} from './events';
export type {
  PreviewErrorStage,
  PreviewErrorPayload,
  PreviewRenderedPayload,
  PreviewReporter,
} from './events';

// 导出字幕 / 歌词解析
export { parseSubtitle, formatSubtitleTime } from './utils/subtitleParser';
export type {
  SubtitleCue,
  SubtitleWord,
  SubtitleParseResult,
  SubtitleFormat,
} from './utils/subtitleParser';

// 导出 ZIP 工具
export {
  loadZip,
  listZipEntries,
  buildZipTree,
  readZipEntryText,
  readZipEntryBlob,
} from './utils/zipReader';
export type { ZipEntryInfo, ZipTreeNode } from './utils/zipReader';

// 导出 Excel 数据转换
export {
  convertWorkbookToSpreadsheetData,
  convertCsvToSpreadsheetData,
  getSpreadsheetRowCount,
  normalizeExcelBuffer,
} from './utils/excelDataConverter';
export type { XSheetData } from './utils/excelDataConverter';

// 导出旧版 Office（.doc / .ppt / .xls）解析
export {
  parseLegacyDoc,
  legacyDocToHtml,
  renderLegacyDocHtml,
  parseLegacyPpt,
  legacyPptToHtml,
  renderLegacyPptHtml,
  parseLegacyXls,
  convertLegacyXlsToSpreadsheetData,
  isLegacyXls,
} from './utils/legacy-office';
export type {
  LegacyDocPreview,
  LegacyDocTheme,
  LegacyPptPreview,
  LegacyPptSlide,
  LegacyPptTheme,
  LegacyPptTable,
  LegacyPptSize,
  LegacyXlsWorkbook,
  LegacyXlsSheet,
  LegacyXlsCell,
  LegacyXlsMerge,
} from './utils/legacy-office';

// 导出 OOXML（.docx / .pptx 尺寸）
export { readDocxTheme, docxThemeToCssVars, DOCX_MAMMOTH_STYLE_MAP, readPptxSlideSize } from './utils/ooxml';
export type { DocxTheme, PptxSlideSize } from './utils/ooxml';

// 导出 PDF.js Worker 配置
export { configurePdfWorker, getPdfDocumentOptions } from './utils/pdfWorker';
export type { PdfWorkerOptions, PdfDocumentOptions } from './utils/pdfWorker';

// 导出 Uint8Array hex/base64 polyfill（pdfjs 6.x 在 webpack/umi 环境下必需）
export { installUint8ArrayHexBase64Polyfill } from './utils/uint8ArrayPolyfill';

// 导出 i18n 国际化
export { createTranslator, builtInMessages, PreviewError, translateError } from './i18n';
export type {
  Locale,
  MessageKey,
  Messages,
  TranslateParams,
  Translator,
  CreateTranslatorOptions,
} from './i18n/types';

// 导出 MIME 类型工具
export {
  EXTENSION_TO_MIME,
  getMimeTypeFromExtension,
  getMimeTypeFromFileName,
  isAdvancedImageFormat,
  isRawFormat,
} from './utils/mimeTypes';

// 导出图片解码 loader 注册与调度
export {
  registerLoader,
  getLoader,
  hasLoader,
  getLoaderForMimeType,
  detectImageFormat,
} from './loaders/registry';
export type {
  ImageDecoder,
  DecodeOptions,
  ImageMetadata,
  LoaderRegistry,
} from './loaders/types';

// 导出耗时图片格式的 Worker 解码能力
export { shouldUseWorker, decodeInWorker } from './workers/workerClient';

// 导出渲染器事件桥（订阅 / attach / 原生实例逃生舱）
export {
  createRendererBridge,
  createNoopRendererBridge,
} from './renderer-bridge/bridge';
export type {
  BridgeSink,
  RendererBridgeOptions,
  RendererBridge,
} from './renderer-bridge/bridge';
export {
  createRendererEventHub,
  createNoopRendererEventHub,
} from './renderer-bridge/hub';
export type {
  RendererEventHub,
  RendererEventHubContext,
  RendererEventHubOptions,
} from './renderer-bridge/hub';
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
} from './renderer-bridge/types';

// 导出文件类型到渲染器标识的映射
export { getRendererId } from './utils/rendererId';

// 导出电子表格 sheet 纯函数
export {
  getSheetNames,
  resolveSheetIndex,
  buildSheetState,
} from './utils/spreadsheetSheets';
export type { NamedSheet } from './utils/spreadsheetSheets';

// 导出框架无关控制器（事件通道 / 导航 / 图片视口与解码 / PDF 文档）
export { createPreviewEventsChannel } from './controllers/previewEventsChannel';
export type {
  PreviewEventsContext,
  PreviewEventsChannelOptions,
  PreviewEventsChannel,
} from './controllers/previewEventsChannel';
export {
  getPreviousIndex,
  getNextIndex,
  resolveKeyboardNavAction,
} from './controllers/navigation';
export type { KeyboardNavParams, KeyboardNavAction } from './controllers/navigation';
export {
  IMAGE_MIN_ZOOM,
  IMAGE_MAX_ZOOM,
  IMAGE_ZOOM_STEP,
  IMAGE_WHEEL_STEP,
  createImageViewportController,
  getImageTransformCss,
} from './controllers/imageViewportController';
export type {
  ImageSize,
  ImagePosition,
  ImageContainerBox,
  ImageContainerRect,
  ImageMeasurableContainer,
  ImageTouchPoint,
  ImageTouchEventLike,
  ImageWheelEventLike,
  ImageViewportState,
  ImageViewportControllerOptions,
  ImageViewportController,
} from './controllers/imageViewportController';
export { createImageDecodeController } from './controllers/imageDecodeController';
export type {
  ImageDecodeState,
  ImageDecodeControllerDeps,
  ImageDecodeController,
} from './controllers/imageDecodeController';
export {
  PDF_MIN_ZOOM,
  PDF_MAX_ZOOM,
  PDF_ZOOM_STEP,
  escapeHtmlText,
  renderPdfOutlineHtml,
  findActiveOutlineKey,
  createPdfDocumentController,
} from './controllers/pdfDocumentController';
export type {
  PdfOutlineItem,
  PdfPageProxyLike,
  PdfDocumentProxyLike,
  PdfJsLike,
  PdfDocumentState,
  PdfDocumentControllerDeps,
  PdfDocumentController,
} from './controllers/pdfDocumentController';
