<script setup lang="ts">
import {
  PreviewError,
  IMAGE_MAX_ZOOM,
  IMAGE_MIN_ZOOM,
  createImageDecodeController,
  createImageViewportController,
  formatFileSize,
  getImageTransformCss,
  type PreviewFile,
} from '@eternalheart/file-preview-core';
import { ref, shallowRef, watch, onMounted, onBeforeUnmount, computed } from 'vue';
import { ZoomIn, ZoomOut, RotateCw, RotateCcw, Scan, RefreshCw, Maximize2 } from 'lucide-vue-next';
import { useTranslator } from '../../composables/useTranslator';
import { useFetcher } from '../../composables/useRequest';
import { usePreviewEvents } from '../../composables/usePreviewEvents';
import RendererError from '../RendererError.vue';
import { ToolbarEventEmitter } from '../base.types';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';

const props = defineProps<{
  url: string;
  fileSize?: number;
  file?: PreviewFile | File;
}>();

const emitter = new ToolbarEventEmitter();

const { t } = useTranslator();
const fetcher = useFetcher();
const reporter = usePreviewEvents();

const loaded = ref(false);
const error = ref<string | null>(null);
const imgRef = ref<HTMLImageElement | null>(null);
const containerRef = ref<HTMLDivElement | null>(null);

const viewportCtrl = createImageViewportController();
const decodeCtrl = createImageDecodeController({
  getFetcher: () => fetcher.value,
  getTranslator: () => t.value,
  reporter,
});

const viewport = shallowRef(viewportCtrl.getState());
const decodeState = shallowRef(decodeCtrl.getState());

const unsubViewport = viewportCtrl.subscribe((next) => {
  viewport.value = next;
});
const unsubDecode = decodeCtrl.subscribe((next) => {
  decodeState.value = next;
});

watch(
  [() => viewport.value.zoom, () => viewport.value.rotation, t],
  () => {
    emitter.notify();
  },
);

const handleFitToWidth = () => {
  viewportCtrl.fitToContainer(containerRef.value);
};

// 工具栏配置（对齐 React 的 4 个按钮组）
const getToolbarGroups = (): ToolbarGroup[] => [
  {
    items: [
      {
        type: 'button',
        icon: ZoomOut,
        tooltip: t.value('toolbar.zoom_out'),
        action: () => viewportCtrl.zoomOut(),
        disabled: viewport.value.zoom <= IMAGE_MIN_ZOOM,
      },
      {
        type: 'text',
        content: `${Math.round(viewport.value.zoom * 100)}%`,
        minWidth: '3rem',
      },
      {
        type: 'button',
        icon: ZoomIn,
        tooltip: t.value('toolbar.zoom_in'),
        action: () => viewportCtrl.zoomIn(),
        disabled: viewport.value.zoom >= IMAGE_MAX_ZOOM,
      },
    ],
  },
  {
    items: [
      {
        type: 'button',
        icon: Scan,
        tooltip: t.value('toolbar.fit_to_window'),
        action: handleFitToWidth,
      },
      {
        type: 'button',
        icon: Maximize2,
        tooltip: t.value('toolbar.original_size'),
        action: () => viewportCtrl.originalSize(),
      },
    ],
  },
  {
    items: [
      {
        type: 'button',
        icon: RotateCcw,
        tooltip: t.value('toolbar.rotate_left'),
        action: () => viewportCtrl.rotateLeft(),
      },
      {
        type: 'button',
        icon: RotateCw,
        tooltip: t.value('toolbar.rotate_right'),
        action: () => viewportCtrl.rotateRight(),
      },
    ],
  },
  {
    items: [
      {
        type: 'button',
        icon: RefreshCw,
        tooltip: t.value('toolbar.reset'),
        action: handleFitToWidth,
      },
    ],
  },
];

defineExpose<RendererHandle>({
  getToolbarGroups,
  onToolbarChange: (listener) => emitter.subscribe(listener),
});

watch(
  () => [props.url, props.file] as const,
  ([nextUrl, nextFile]) => {
    loaded.value = false;
    error.value = null;
    viewportCtrl.resetForNewImage();
    void decodeCtrl.load(nextUrl, nextFile);
  },
  { immediate: true },
);

let unbindContainer: (() => void) | null = null;
onMounted(() => {
  if (containerRef.value) {
    unbindContainer = viewportCtrl.bindContainer(containerRef.value);
  }
});

onBeforeUnmount(() => {
  unbindContainer?.();
  unbindContainer = null;
  unsubViewport();
  unsubDecode();
  decodeCtrl.dispose();
});

const handleLoad = (e: Event) => {
  loaded.value = true;
  const img = e.currentTarget as HTMLImageElement;
  viewportCtrl.setNaturalSize(img.naturalWidth, img.naturalHeight, containerRef.value);
  reporter.ready();
};

const handleError = () => {
  error.value = t.value('image.load_failed');
  loaded.value = true;
  reporter.error(new PreviewError('image.load_failed'), 'request');
};

const transformStyle = computed(() => ({
  transform: getImageTransformCss(viewport.value),
  transformOrigin: 'center',
  transition: viewport.value.isDragging ? 'none' : 'transform 0.3s ease-out',
  opacity: loaded.value && !error.value && !decodeState.value.decodeError ? 1 : 0,
}));

const sizeText = computed(() => {
  if (props.fileSize == null) return '';
  return ` · ${formatFileSize(props.fileSize)}`;
});
</script>

<template>
  <div
    ref="containerRef"
    class="vfp-relative vfp-flex vfp-items-center vfp-justify-center vfp-w-full vfp-h-full vfp-overflow-hidden"
    :style="{ cursor: viewport.isDragging ? 'grabbing' : 'grab', touchAction: 'none' }"
    @mousedown="viewportCtrl.handleMouseDown($event)"
    @mousemove="viewportCtrl.handleMouseMove($event, containerRef)"
    @mouseup="viewportCtrl.handleMouseUp()"
    @mouseleave="viewportCtrl.handleMouseUp()"
  >
    <!-- 解码中 -->
    <div
      v-if="decodeState.decoding"
      class="vfp-absolute vfp-inset-0 vfp-renderer-loading vfp-bg-surface-1/80 vfp-z-10"
    >
      <div class="vfp-renderer-loading-content">
        <div class="vfp-renderer-spinner" />
        <p class="vfp-renderer-loading-text">
          {{ t('image.decoding') }} <span v-if="decodeState.decodeProgress > 0">{{ Math.round(decodeState.decodeProgress) }}%</span>
        </p>
      </div>
    </div>

    <!-- 解码错误 -->
    <RendererError v-if="decodeState.decodeError" :message="t('image.decode_failed')" :detail="decodeState.decodeError" />

    <div v-if="!loaded && !error && !decodeState.decoding && !decodeState.decodeError" class="vfp-renderer-loading">
      <div class="vfp-renderer-loading-content">
        <div class="vfp-renderer-spinner" />
        <span class="vfp-renderer-loading-text">{{ t('common.loading') }}</span>
      </div>
    </div>

    <RendererError v-if="error" :message="error" />

    <img
      v-if="decodeState.imageSrc"
      ref="imgRef"
      :src="decodeState.imageSrc"
      alt="Preview"
      :class="['vfp-max-w-none vfp-select-none', (!loaded || error || decodeState.decodeError) && 'vfp-hidden']"
      :style="transformStyle"
      :draggable="false"
      @load="handleLoad"
      @error="handleError"
      @dblclick="viewportCtrl.doubleClick()"
    />

    <div
      v-if="loaded && !error && viewport.naturalSize.width > 0"
      class="vfp-absolute vfp-bottom-2 vfp-right-3 vfp-text-[10px] vfp-text-fg-disabled hover:vfp-text-fg-secondary vfp-transition-colors vfp-pointer-events-auto vfp-select-none vfp-cursor-default"
    >
      {{ viewport.naturalSize.width }} × {{ viewport.naturalSize.height }}{{ sizeText }}
    </div>

    <!-- 多页 TIFF 翻页器 -->
    <div
      v-if="decodeState.totalPages > 1"
      class="vfp-absolute vfp-bottom-2 vfp-left-1/2 -vfp-translate-x-1/2 vfp-flex vfp-items-center vfp-gap-2 vfp-px-3 vfp-py-1.5 vfp-bg-surface-toolbar vfp-border vfp-border-line vfp-rounded-lg vfp-text-sm vfp-text-fg-primary vfp-shadow-md"
    >
      <button
        type="button"
        :disabled="decodeState.currentPage <= 1 || decodeState.decoding"
        class="vfp-px-2 vfp-py-0.5 vfp-rounded hover:vfp-bg-surface-nav-hover disabled:vfp-opacity-40 disabled:vfp-cursor-not-allowed"
        @click="decodeCtrl.goToPage(decodeState.currentPage - 1)"
      >
        {{ t('toolbar.prev_page') }}
      </button>
      <span class="vfp-text-fg-secondary vfp-tabular-nums">
        {{ decodeState.currentPage }} / {{ decodeState.totalPages }}
      </span>
      <button
        type="button"
        :disabled="decodeState.currentPage >= decodeState.totalPages || decodeState.decoding"
        class="vfp-px-2 vfp-py-0.5 vfp-rounded hover:vfp-bg-surface-nav-hover disabled:vfp-opacity-40 disabled:vfp-cursor-not-allowed"
        @click="decodeCtrl.goToPage(decodeState.currentPage + 1)"
      >
        {{ t('toolbar.next_page') }}
      </button>
    </div>
  </div>
</template>
