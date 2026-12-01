import { Injectable, computed, inject, signal } from '@angular/core';
import {
  createFetcher,
  resolveConsumableUrl,
  type Fetcher,
  type FileLoader,
  type PreviewFile,
} from '../fp-core';
import { PreviewEventsService } from './preview-events.service';

export interface RequestContextOptions {
  loadFile?: FileLoader;
}

@Injectable()
export class RequestService {
  private readonly optionsSig = signal<RequestContextOptions>({});
  /** 事件通道可选：单独使用 RequestService 时不影响既有行为 */
  private readonly events = inject(PreviewEventsService, { optional: true });

  // 组件层不再接受 requestInit / requestHandler：内部 fetcher 只做普通请求与错误包装
  readonly fetcher = computed<Fetcher>(() =>
    createFetcher({
      onRequestError: (url, error) => this.events?.reportRequestError(url, error),
    }),
  );

  /** 下载专用 fetcher：不绑定错误上报，下载失败不应触发预览 onError */
  readonly downloadFetcher = computed<Fetcher>(() => createFetcher());

  readonly loadFile = computed(() => this.optionsSig().loadFile);

  configure(options: RequestContextOptions): void {
    this.optionsSig.set(options);
  }

  /**
   * 通过 loadFile 取数并转成可消费 URL。调用方需在不再使用时调用 revoke。
   * 未配置 loadFile 时抛出，调用方应先判断 `loadFile()`。
   */
  async resolveWithLoader(
    file: PreviewFile,
    signal: AbortSignal,
  ): Promise<{ url: string; revoke: (() => void) | null }> {
    const loader = this.optionsSig().loadFile;
    if (!loader) throw new Error('[file-preview] loadFile is not configured');
    return resolveConsumableUrl(await loader(file, { signal }));
  }
}
