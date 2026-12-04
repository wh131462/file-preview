import { PreviewRequestError, resolveErrorStage } from '../events';
import type {
  PreviewErrorPayload,
  PreviewErrorStage,
  PreviewRenderedPayload,
  PreviewReporter,
} from '../events';
import type { PreviewFile } from '../types';
import { getFileType } from '../utils/fileType';

/** 顶层聚合时补齐的上下文。 */
export interface PreviewEventsContext {
  /** 当前文件 */
  file?: PreviewFile;
  /** 当前索引 */
  index: number;
  /** 本代次可接受的 URL 集合（原始 URL 与 resolved URL） */
  urls: string[];
}

export interface PreviewEventsChannelOptions {
  /** 拉取式上下文读取器（适合 React / Vue 响应式读取）；未传时可通过 `configure()` 推送 */
  getContext?: () => PreviewEventsContext;
  onError?: (payload: PreviewErrorPayload) => void;
  onRendered?: (payload: PreviewRenderedPayload) => void;
}

export interface PreviewEventsChannel {
  /** 供内置渲染器上报的最小通道 */
  readonly reporter: PreviewReporter;
  /** 顶层上报：补上下文 + 代次校验 + 去重后派发 */
  report: (error: unknown, stage?: PreviewErrorStage, cause?: unknown) => void;
  /** 请求阶段失败：仅当失败 URL 匹配当前文件原始 URL 时上报 */
  reportRequestError: (url: string, error: unknown) => void;
  /** 推送最新上下文（未提供 getContext 时使用） */
  configure: (context: PreviewEventsContext) => void;
  setErrorListener: (listener: ((payload: PreviewErrorPayload) => void) | null) => void;
  setRenderedListener: (listener: ((payload: PreviewRenderedPayload) => void) | null) => void;
  /** 切换文件时清理其它文件的去重状态（保留 begun 用于丢弃旧渲染器的迟到回调） */
  reset: () => void;
}

/** 一次加载的去重键：同一 index + 同一原始 URL 视为同一次加载。 */
function fileKey(ctx: PreviewEventsContext): string {
  return `${ctx.index}:${ctx.file?.url ?? ''}`;
}

/** 对外保留原始异常，PreviewRequestError 只作为阶段标记。 */
function originalError(error: unknown): unknown {
  return error instanceof PreviewRequestError && error.cause !== undefined
    ? error.cause
    : error;
}

/**
 * 创建框架无关的预览事件通道：
 * 统一处理代次校验、一次加载去重、请求阶段推断与首屏耗时统计。
 */
export function createPreviewEventsChannel(
  options: PreviewEventsChannelOptions = {},
): PreviewEventsChannel {
  let pushedContext: PreviewEventsContext = { index: 0, urls: [] };
  let errorListener: ((payload: PreviewErrorPayload) => void) | null = options.onError ?? null;
  let renderedListener: ((payload: PreviewRenderedPayload) => void) | null = options.onRendered ?? null;

  const reportedKeys = new Set<string>();
  const renderedKeys = new Set<string>();
  /** 当前渲染器声明的加载代次；reset 不清空，用于丢弃旧文件的迟到回调 */
  let begun: { url: string; index: number; startedAt: number } | null = null;

  const readContext = (): PreviewEventsContext =>
    options.getContext ? options.getContext() : pushedContext;

  const emit = (
    error: unknown,
    stage?: PreviewErrorStage,
    cause?: unknown,
    url?: string,
  ) => {
    const ctx = readContext();
    if (!ctx.file) return;

    // 代次校验：URL 不属于当前文件（blob 已换代 / 旧文件迟到回调）直接丢弃
    if (url && ctx.urls.length > 0 && !ctx.urls.includes(url)) return;

    // 同一次加载只派发一次
    const key = fileKey(ctx);
    if (reportedKeys.has(key)) return;
    reportedKeys.add(key);

    const payload: PreviewErrorPayload = {
      file: ctx.file,
      index: ctx.index,
      error: originalError(error),
      stage: resolveErrorStage(error, stage),
    };
    if (cause !== undefined) payload.cause = cause;

    errorListener?.(payload);
  };

  const reporter: PreviewReporter = {
    begin(url) {
      begun = {
        url,
        index: readContext().index,
        startedAt: Date.now(),
      };
    },
    error(error, stage) {
      const ctx = readContext();
      const current = begun;
      // 渲染器实例所属代次已切换：迟到的错误不能算在当前文件头上
      if (current && current.index !== ctx.index) return;
      emit(error, stage, undefined, current?.url || ctx.file?.url);
    },
    ready() {
      const ctx = readContext();
      if (!ctx.file) return;
      const current = begun;
      if (current && current.index !== ctx.index) return;
      const url = current?.url || ctx.file.url;
      if (url && ctx.urls.length > 0 && !ctx.urls.includes(url)) return;

      const key = fileKey(ctx);
      if (renderedKeys.has(key)) return;
      renderedKeys.add(key);

      const payload: PreviewRenderedPayload = {
        file: ctx.file,
        index: ctx.index,
        fileType: getFileType(ctx.file),
      };
      if (current && current.index === ctx.index) {
        payload.durationMs = Date.now() - current.startedAt;
      }
      renderedListener?.(payload);
    },
  };

  return {
    reporter,
    report(error, stage, cause) {
      emit(error, stage, cause);
    },
    reportRequestError(url, error) {
      const file = readContext().file;
      if (!file || file.url !== url) return;
      emit(error, 'request');
    },
    configure(context) {
      pushedContext = context;
    },
    setErrorListener(listener) {
      errorListener = listener;
    },
    setRenderedListener(listener) {
      renderedListener = listener;
    },
    reset() {
      // 只清其它文件的去重状态：保留当前键，避免渲染期先上报、effect 后清理导致重复派发
      // begun 不清空，用于丢弃旧渲染器的迟到回调
      const currentKey = fileKey(readContext());
      for (const key of reportedKeys) {
        if (key !== currentKey) reportedKeys.delete(key);
      }
      for (const key of renderedKeys) {
        if (key !== currentKey) renderedKeys.delete(key);
      }
    },
  };
}
