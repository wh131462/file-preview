import React, { createContext, useCallback, useContext, useMemo, useRef } from 'react';
import {
  createPreviewEventsChannel,
  noopReporter,
  type PreviewErrorPayload,
  type PreviewErrorStage,
  type PreviewEventsContext as CorePreviewEventsContext,
  type PreviewRenderedPayload,
  type PreviewReporter,
} from '@eternalheart/file-preview-core';

/** 顶层聚合时补齐的上下文。 */
export type PreviewEventsHostContext = CorePreviewEventsContext;

export interface PreviewEventsValue {
  /** 供内置渲染器上报的通道 */
  reporter: PreviewReporter;
  /** 顶层自用：补上下文 + 代次校验 + 去重后派发 */
  report: (error: unknown, stage?: PreviewErrorStage, cause?: unknown) => void;
  /** 切换文件时重置代次与去重状态 */
  reset: () => void;
}

const PreviewEventsContext = createContext<PreviewEventsValue | null>(null);

/**
 * 创建顶层事件通道（供 FilePreviewContent 自己持有，再通过 PreviewEventsProvider 下发给渲染器）。
 * 去重与代次校验由 core 通道统一完成，宿主只会收到干净的 payload。
 */
export function usePreviewEventsChannel(
  getContext: () => PreviewEventsHostContext,
  onError?: (payload: PreviewErrorPayload) => void,
  onRendered?: (payload: PreviewRenderedPayload) => void,
): PreviewEventsValue {
  const getContextRef = useRef(getContext);
  getContextRef.current = getContext;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;

  const channel = useMemo(
    () =>
      createPreviewEventsChannel({
        getContext: () => getContextRef.current(),
        onError: (payload) => onErrorRef.current?.(payload),
        onRendered: (payload) => onRenderedRef.current?.(payload),
      }),
    [],
  );

  const report = useCallback(
    (error: unknown, stage?: PreviewErrorStage, cause?: unknown) => {
      channel.report(error, stage, cause);
    },
    [channel],
  );

  const reset = useCallback(() => {
    channel.reset();
  }, [channel]);

  return useMemo<PreviewEventsValue>(
    () => ({
      reporter: channel.reporter,
      report,
      reset,
    }),
    [channel, report, reset],
  );
}

/** 把事件通道下发给渲染器子树。 */
export const PreviewEventsProvider: React.FC<{
  value: PreviewEventsValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <PreviewEventsContext.Provider value={value}>{children}</PreviewEventsContext.Provider>
);

/** 渲染器侧使用；未接入事件通道时返回 noop。 */
export function usePreviewEvents(): PreviewReporter {
  return useContext(PreviewEventsContext)?.reporter ?? noopReporter;
}
