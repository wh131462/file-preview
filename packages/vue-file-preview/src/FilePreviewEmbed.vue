<script setup lang="ts">
import { ref, toRef, getCurrentInstance, onMounted, onUpdated, onBeforeUnmount } from 'vue';
import type { CSSProperties } from 'vue';
import type { PreviewFile, PreviewFileInput, EmptyHintMode, Locale, Messages, Theme, CustomRendererEventPayload, RequestHandler, RequestInitFactory, ShouldFetchAsBlob, FileLoader, PreviewErrorPayload, PreviewRenderedPayload, PreviewRendererAccessor, RendererEvent, RendererHooks, RendererProps } from '@eternalheart/file-preview-core';
import type { CustomRenderer } from './types';
import FilePreviewContent from './FilePreviewContent.vue';
import { useThemeMode } from './composables/useThemeMode';

interface Props {
  files: PreviewFileInput[];
  currentIndex?: number;
  customRenderers?: CustomRenderer[];
  /** 宽度,默认 100% 填充父容器 */
  width?: number | string;
  /** 高度,默认 100% 填充父容器 */
  height?: number | string;
  /** 语言 */
  locale?: Locale;
  /** 自定义翻译字典 */
  messages?: Partial<Record<Locale, Partial<Messages>>>;
  /** 无头模式：隐藏工具栏和导航箭头 */
  headless?: boolean;
  /** 主题模式，默认 'dark' */
  theme?: Theme;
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
  /** 关闭回调 */
  onClose?: () => void;
  /** 加载/渲染失败回调（与 `@error` 等价） */
  onError?: (payload: PreviewErrorPayload) => void;
  /** 首屏内容可交互回调（与 `@rendered` 等价） */
  onRendered?: (payload: PreviewRenderedPayload) => void;
  /** 是否显示关闭按钮，默认根据 mode 决定（embed: false） */
  showClose?: boolean;
  /** 是否显示下载按钮，默认 true */
  showDownload?: boolean;
  /** 是否显示文件导航箭头，默认 true */
  showNavigation?: boolean;
  /** 是否循环导航文件，默认 false */
  loopNavigation?: boolean;
  /** 空内容提示策略，默认 'auto'（文本类空白、结构化类型提示） */
  emptyHint?: EmptyHintMode;
  /** 按渲染器传入的受控参数，如 `{ xlsx: { activeSheetName: 'Sheet2' } }` */
  rendererProps?: RendererProps;
  /** 按渲染器追加事件挂载逻辑 */
  rendererHooks?: RendererHooks;
}

const props = withDefaults(defineProps<Props>(), {
  currentIndex: 0,
  customRenderers: () => [],
  width: '100%',
  height: '100%',
  locale: undefined,
  messages: undefined,
  headless: false,
  theme: 'dark',
  loadFile: undefined,
  requestInit: undefined,
  requestHandler: undefined,
  shouldFetchAsBlob: undefined,
  onDownload: undefined,
  onClose: undefined,
  onError: undefined,
  onRendered: undefined,
  showClose: undefined,
  showDownload: true,
  showNavigation: true,
  loopNavigation: false,
  emptyHint: 'auto',
  rendererProps: undefined,
  rendererHooks: undefined,
});

const emit = defineEmits<{
  (e: 'navigate', index: number): void;
  (e: 'custom-event', payload: CustomRendererEventPayload): void;
  (e: 'close'): void;
  (e: 'error', payload: PreviewErrorPayload): void;
  (e: 'rendered', payload: PreviewRenderedPayload): void;
  (e: 'renderer-event', payload: RendererEvent): void;
}>();

const resolvedTheme = useThemeMode(toRef(props, 'theme'));

// 渲染器访问接口转发：ref 用法与 Content 一致
const contentRef = ref<PreviewRendererAccessor | null>(null);
const NOOP_UNSUBSCRIBE = () => {};
const rendererAccessor: PreviewRendererAccessor = {
  on: (type, callback, options) =>
    contentRef.value?.on(type, callback, options) ?? NOOP_UNSUBSCRIBE,
  onAny: (callback, options) =>
    contentRef.value?.onAny(callback, options) ?? NOOP_UNSUBSCRIBE,
  getRendererId: () => contentRef.value?.getRendererId() ?? null,
  getState: <T = unknown>() => contentRef.value?.getState<T>() ?? null,
  getNativeInstance: <T = unknown>() => contentRef.value?.getNativeInstance<T>() ?? null,
  onNativeInstanceChange: (callback) =>
    contentRef.value?.onNativeInstanceChange(callback) ?? NOOP_UNSUBSCRIBE,
  getController: <T extends { readonly kind: string } = { readonly kind: string }>() =>
    contentRef.value?.getController<T>() ?? null,
};
defineExpose(rendererAccessor);

// 宿主绑定 `@renderer-event` 时才向 Content 订阅，未绑定时不产生无效派发
const currentInstance = getCurrentInstance();
let stopRendererEventForward: (() => void) | null = null;
const syncRendererEventForwarding = () => {
  const bound = typeof currentInstance?.vnode.props?.onRendererEvent === 'function';
  if (bound && !stopRendererEventForward && contentRef.value) {
    stopRendererEventForward = contentRef.value.onAny((event) => emit('renderer-event', event));
  } else if (!bound && stopRendererEventForward) {
    stopRendererEventForward();
    stopRendererEventForward = null;
  }
};
onMounted(syncRendererEventForwarding);
onUpdated(syncRendererEventForwarding);
onBeforeUnmount(() => {
  stopRendererEventForward?.();
  stopRendererEventForward = null;
});

const wrapperStyle: CSSProperties = {
  width: typeof props.width === 'number' ? `${props.width}px` : props.width,
  height: typeof props.height === 'number' ? `${props.height}px` : props.height,
};
</script>

<template>
  <div class="vfp-root" :style="wrapperStyle" :data-theme="resolvedTheme">
    <div class="vfp-relative vfp-w-full vfp-h-full vfp-overflow-hidden vfp-bg-surface-overlay">
      <FilePreviewContent
        ref="contentRef"
        mode="embed"
        :files="files"
        :current-index="currentIndex"
        :custom-renderers="customRenderers"
        :locale="locale"
        :messages="messages"
        :headless="headless"
        :theme="theme"
        :load-file="loadFile"
        :request-init="requestInit"
        :request-handler="requestHandler"
        :should-fetch-as-blob="shouldFetchAsBlob"
        :on-download="onDownload"
        :on-close="onClose"
        :show-close="showClose"
        :show-download="showDownload"
        :show-navigation="showNavigation"
        :loop-navigation="loopNavigation"
        :empty-hint="emptyHint"
        :renderer-props="rendererProps"
        :renderer-hooks="rendererHooks"
        @navigate="(i) => emit('navigate', i)"
        @custom-event="(p) => emit('custom-event', p)"
        @error="(p) => emit('error', p)"
        @rendered="(p) => emit('rendered', p)"
        @close="() => emit('close')"
      />
    </div>
  </div>
</template>
