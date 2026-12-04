import { Injectable } from '@angular/core';
import {
  createPreviewEventsChannel,
  noopReporter,
  type PreviewErrorPayload,
  type PreviewErrorStage,
  type PreviewEventsContext as CorePreviewEventsContext,
  type PreviewRenderedPayload,
  type PreviewReporter,
} from '../fp-core';

/** 顶层聚合时补齐的上下文。 */
export type PreviewEventsContext = CorePreviewEventsContext;

/**
 * 预览事件通道（element-level provider）。
 * 渲染器通过 inject(PreviewEventsService) 取 reporter 上报；
 * 顶层通过 report 直接上报（请求层、懒加载失败等）。
 * 去重与代次校验由 core 通道统一完成。
 */
@Injectable()
export class PreviewEventsService {
  private readonly channel = createPreviewEventsChannel();

  /** 供渲染器上报的最小通道 */
  readonly reporter: PreviewReporter = this.channel.reporter;

  /** 未接入时的安全默认值，便于渲染器 optional inject */
  static readonly noop = noopReporter;

  setListener(listener: ((payload: PreviewErrorPayload) => void) | null): void {
    this.channel.setErrorListener(listener);
  }

  setRenderedListener(listener: ((payload: PreviewRenderedPayload) => void) | null): void {
    this.channel.setRenderedListener(listener);
  }

  configure(context: PreviewEventsContext): void {
    this.channel.configure(context);
  }

  /** 切换文件或换 URL 时清空其它文件的去重状态（保留 begun 供旧回调校验代次） */
  reset(): void {
    this.channel.reset();
  }

  /** 请求阶段失败：只有当前文件原始 URL 的失败才上报（blob 预取时 fetcher 收到的是原 URL） */
  reportRequestError(url: string, error: unknown): void {
    this.channel.reportRequestError(url, error);
  }

  /** 顶层上报：始终归属当前文件，不依赖 begun 代次 */
  report(error: unknown, stage?: PreviewErrorStage, cause?: unknown): void {
    this.channel.report(error, stage, cause);
  }
}
