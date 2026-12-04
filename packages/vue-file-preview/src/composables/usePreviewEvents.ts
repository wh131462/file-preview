import { inject, provide } from 'vue';
import {
  createPreviewEventsChannel,
  noopReporter,
  type PreviewErrorPayload,
  type PreviewErrorStage,
  type PreviewEventsContext as CorePreviewEventsContext,
  type PreviewRenderedPayload,
  type PreviewReporter,
} from '@eternalheart/file-preview-core';

const PREVIEW_EVENTS_KEY = Symbol('file-preview:events');

/** 顶层聚合时补齐的上下文。 */
export type PreviewEventsHostContext = CorePreviewEventsContext;

export interface PreviewEventsHost {
  /** 供内置渲染器上报的通道 */
  reporter: PreviewReporter;
  /** 顶层自用：补上下文 + 代次校验 + 去重后派发 */
  report: (error: unknown, stage?: PreviewErrorStage, cause?: unknown) => void;
  /** 切换文件时重置去重状态 */
  reset: () => void;
}

/**
 * 提供预览事件通道。
 * - 渲染器通过 usePreviewEvents() 取 reporter 上报；
 * - 顶层通过返回值里的 report 直接上报（请求层、错误边界等）；
 * - 去重与代次校验由 core 通道统一完成，宿主只会收到干净的 payload。
 */
export function providePreviewEvents(
  getContext: () => PreviewEventsHostContext,
  dispatch: (payload: PreviewErrorPayload) => void,
  dispatchRendered?: (payload: PreviewRenderedPayload) => void,
): PreviewEventsHost {
  const channel = createPreviewEventsChannel({
    getContext,
    onError: dispatch,
    onRendered: dispatchRendered,
  });

  provide(PREVIEW_EVENTS_KEY, channel.reporter);

  return {
    reporter: channel.reporter,
    report: channel.report,
    reset: channel.reset,
  };
}

/** 渲染器侧使用；未接入事件通道时返回 noop。 */
export function usePreviewEvents(): PreviewReporter {
  return inject<PreviewReporter>(PREVIEW_EVENTS_KEY, noopReporter);
}
