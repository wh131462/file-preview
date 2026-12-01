<script setup lang="ts">
import { ref, watch, toRef, getCurrentInstance, onMounted, onUpdated, onBeforeUnmount } from 'vue';
import type { PreviewFile, PreviewFileInput, EmptyHintMode, Locale, Messages, Theme, CustomRendererEventPayload, RequestHandler, RequestInitFactory, ShouldFetchAsBlob, FileLoader, PreviewErrorPayload, PreviewRenderedPayload, PreviewRendererAccessor, RendererEvent, RendererHooks, RendererProps } from '@eternalheart/file-preview-core';
import type { CustomRenderer } from './types';
import FilePreviewContent from './FilePreviewContent.vue';
import { useScrollLock } from './composables/useScrollLock';
import { useThemeMode } from './composables/useThemeMode';

interface Props {
  files: PreviewFileInput[];
  currentIndex: number;
  isOpen: boolean;
  customRenderers?: CustomRenderer[];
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
  /** 加载/渲染失败回调（与 `@error` 等价） */
  onError?: (payload: PreviewErrorPayload) => void;
  /** 首屏内容可交互回调（与 `@rendered` 等价） */
  onRendered?: (payload: PreviewRenderedPayload) => void;
  /** 按渲染器传入的受控参数，如 `{ xlsx: { activeSheetName: 'Sheet2' } }` */
  rendererProps?: RendererProps;
  /** 按渲染器追加事件挂载逻辑 */
  rendererHooks?: RendererHooks;
}

const props = withDefaults(defineProps<Props>(), {
  customRenderers: () => [],
  locale: undefined,
  messages: undefined,
  headless: false,
  theme: 'dark',
  loadFile: undefined,
  requestInit: undefined,
  requestHandler: undefined,
  shouldFetchAsBlob: undefined,
  onDownload: undefined,
  showClose: undefined,
  showDownload: true,
  showNavigation: true,
  loopNavigation: false,
  emptyHint: 'auto',
  onError: undefined,
  onRendered: undefined,
  rendererProps: undefined,
  rendererHooks: undefined,
});

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'navigate', index: number): void;
  (e: 'custom-event', payload: CustomRendererEventPayload): void;
  (e: 'error', payload: PreviewErrorPayload): void;
  (e: 'rendered', payload: PreviewRenderedPayload): void;
  (e: 'renderer-event', payload: RendererEvent): void;
}>();

const { lock, unlock } = useScrollLock(() => props.isOpen);

watch(
  () => props.isOpen,
  (open) => {
    if (open) lock();
    else unlock();
  }
);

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

const handleBackdropClick = () => emit('close');
const handleContentClick = (e: MouseEvent) => e.stopPropagation();
const handleWheel = (e: WheelEvent) => e.stopPropagation();
</script>

<template>
  <Teleport to="body">
    <div v-if="isOpen" class="vfp-root" :data-theme="resolvedTheme">
        <div
          class="vfp-fixed vfp-inset-0 vfp-z-[9999] vfp-flex vfp-items-center vfp-justify-center vfp-backdrop-blur-md vfp-overflow-hidden vfp-bg-surface-overlay"
          @click="handleBackdropClick"
          @wheel="handleWheel"
        >
          <div class="vfp-relative vfp-w-full vfp-h-full" @click="handleContentClick">
            <FilePreviewContent
              ref="contentRef"
              mode="modal"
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
              :on-close="() => emit('close')"
              :show-close="showClose"
              :show-download="showDownload"
              :show-navigation="showNavigation"
              :loop-navigation="loopNavigation"
              :empty-hint="emptyHint"
              :renderer-props="rendererProps"
              :renderer-hooks="rendererHooks"
              @close="emit('close')"
              @navigate="(i) => emit('navigate', i)"
              @custom-event="(p) => emit('custom-event', p)"
              @error="(p) => emit('error', p)"
              @rendered="(p) => emit('rendered', p)"
                  />
          </div>
        </div>
    </div>
  </Teleport>
</template>
