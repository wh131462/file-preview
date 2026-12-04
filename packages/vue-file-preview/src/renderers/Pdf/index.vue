<script setup lang="ts">
import { ref, shallowRef, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import {
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  configurePdfWorker,
  createPdfDocumentController,
  getPdfDocumentOptions,
  installUint8ArrayHexBase64Polyfill,
  renderPdfOutlineHtml,
  type PdfJsLike,
} from '@eternalheart/file-preview-core';
// @ts-ignore - pdfjs-dist 类型路径
// Electron 环境使用 legacy 构建版本以避免 Web Streams API 兼容性问题
// 参考: https://github.com/mozilla/pdf.js/issues/16214
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { useTranslator } from '../../composables/useTranslator';
import { usePreviewEvents } from '../../composables/usePreviewEvents';
import RendererError from '../RendererError.vue';
import { X, ZoomIn, ZoomOut, ChevronLeft, ChevronRight, Menu, RefreshCw } from 'lucide-vue-next';
import { ToolbarEventEmitter } from '../base.types';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';

// 立即安装 Uint8Array hex/base64 polyfill（pdfjs 6.x 必需，防止 webpack/umi tree-shake）
installUint8ArrayHexBase64Polyfill();

/**
 * 准备 PDF worker。
 * - 浏览器：使用 CDN 上的 legacy worker（独立 worker 线程，性能好）。
 * - Electron：worker 独立作用域缺 Uint8Array hex/base64 polyfill，会抛 `toHex is not a function`。
 *   将 worker 模块挂到 `globalThis.pdfjsWorker`，强制 pdfjs 主线程执行 worker 逻辑，
 *   复用主线程已装的 polyfill，并绕开 CDN / worker 作用域问题。
 */
let pdfWorkerPrepared: Promise<void> | null = null;
function preparePdfWorker(): Promise<void> {
  if (pdfWorkerPrepared) return pdfWorkerPrepared;
  pdfWorkerPrepared = (async () => {
    const isElectron = typeof navigator !== 'undefined' && /electron/i.test(navigator.userAgent);
    if (isElectron) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = globalThis as any;
      if (typeof globalThis !== 'undefined' && !g.pdfjsWorker) {
        // @ts-ignore - pdfjs worker 无类型声明
        const workerModule = await import(/* webpackChunkName: "pdf.worker" */ /* @vite-ignore */ 'pdfjs-dist/legacy/build/pdf.worker.mjs');
        g.pdfjsWorker = workerModule;
      }
    }

    const configuredOptions = getPdfDocumentOptions();
    configurePdfWorker(pdfjsLib, {
      ...configuredOptions,
      workerSrc: pdfjsLib.GlobalWorkerOptions.workerSrc || undefined,
    });
  })();
  return pdfWorkerPrepared;
}

const props = defineProps<{
  url: string;
}>();

const emitter = new ToolbarEventEmitter();

const { t } = useTranslator();
const reporter = usePreviewEvents();

const scrollContainerRef = ref<HTMLDivElement | null>(null);

const pdfCtrl = createPdfDocumentController({
  pdfjsLib: pdfjsLib as unknown as PdfJsLike,
  prepareWorker: preparePdfWorker,
  getDocumentOptions: getPdfDocumentOptions,
  classPrefix: 'vfp',
  getTranslator: () => t.value,
  reporter,
});

const pdfState = shallowRef(pdfCtrl.getState());
const unsub = pdfCtrl.subscribe((next) => {
  pdfState.value = next;
});

watch(
  [
    () => pdfState.value.zoom,
    () => pdfState.value.currentPage,
    () => pdfState.value.numPages,
    () => pdfState.value.showOutline,
    () => pdfState.value.outline.length,
    t,
  ],
  () => {
    emitter.notify();
  },
);

// 工具栏配置
const getToolbarGroups = (): ToolbarGroup[] => {
  const groups: ToolbarGroup[] = [];
  const state = pdfState.value;

  if (state.numPages === 0) return groups;

  if (state.outline.length > 0) {
    groups.push({
      items: [
        {
          type: 'button',
          icon: Menu,
          tooltip: t.value('toolbar.outline'),
          action: () => pdfCtrl.toggleOutline(),
          active: state.showOutline,
        },
      ],
    });
  }

  groups.push({
    items: [
      {
        type: 'button',
        icon: ChevronLeft,
        tooltip: t.value('toolbar.prev_page'),
        action: () => pdfCtrl.prevPage(),
        disabled: state.currentPage <= 1,
      },
      {
        type: 'text',
        content: `${state.currentPage} / ${state.numPages}`,
        minWidth: '4rem',
      },
      {
        type: 'button',
        icon: ChevronRight,
        tooltip: t.value('toolbar.next_page'),
        action: () => pdfCtrl.nextPage(),
        disabled: state.currentPage >= state.numPages,
      },
    ],
  });

  groups.push({
    items: [
      {
        type: 'button',
        icon: ZoomOut,
        tooltip: t.value('toolbar.zoom_out'),
        action: () => pdfCtrl.zoomOut(),
        disabled: state.zoom <= PDF_MIN_ZOOM,
      },
      {
        type: 'text',
        content: `${Math.round(state.zoom * 100)}%`,
        minWidth: '3rem',
      },
      {
        type: 'button',
        icon: ZoomIn,
        tooltip: t.value('toolbar.zoom_in'),
        action: () => pdfCtrl.zoomIn(),
        disabled: state.zoom >= PDF_MAX_ZOOM,
      },
    ],
  });

  groups.push({
    items: [
      {
        type: 'button',
        icon: RefreshCw,
        tooltip: t.value('toolbar.reset'),
        action: () => pdfCtrl.resetZoom(),
      },
    ],
  });

  return groups;
};

defineExpose<RendererHandle>({
  getToolbarGroups,
  onToolbarChange: (listener) => emitter.subscribe(listener),
});

const outlineHtml = computed(() =>
  renderPdfOutlineHtml(pdfState.value.outline, pdfState.value.activeOutlineItem, 'vfp'),
);

const onOutlineClick = (e: Event) => {
  const target = e.target as HTMLElement;
  const button = target.closest('[data-outline-key]');
  if (!button) return;

  const itemKey = button.getAttribute('data-outline-key');
  const destStr = button.getAttribute('data-outline-dest');
  if (!itemKey || !destStr) return;

  try {
    const dest = JSON.parse(destStr);
    void pdfCtrl.jumpToOutline(dest, itemKey, 300);
  } catch (err) {
    console.error(t.value('pdf.outline_target_failed') + ':', err);
  }
};

watch(
  () => props.url,
  (nextUrl) => {
    if (nextUrl) {
      void pdfCtrl.load(nextUrl);
    }
  },
  { immediate: true },
);

watch(
  [() => pdfState.value.numPages, () => pdfState.value.error],
  ([numPages, err]) => {
    if (numPages > 0 && !err) {
      void nextTick(() => pdfCtrl.syncPlaceholders());
    }
  },
);

onMounted(() => {
  if (scrollContainerRef.value) {
    pdfCtrl.mount(scrollContainerRef.value);
  }
});

onBeforeUnmount(() => {
  unsub();
  pdfCtrl.dispose();
});
</script>

<template>
  <div class="vfp-relative vfp-w-full vfp-h-full">
    <!-- 大纲侧边栏 -->
    <div
      v-if="pdfState.outline.length > 0"
      class="vfp-absolute vfp-inset-0 vfp-z-20 vfp-flex vfp-transition-opacity vfp-duration-300"
      :style="{
        opacity: pdfState.showOutline ? 1 : 0,
        pointerEvents: pdfState.showOutline ? 'auto' : 'none',
      }"
    >
      <div
        class="vfp-w-72 vfp-max-w-[80%] vfp-h-full vfp-bg-surface-overlay vfp-backdrop-blur-xl vfp-border-r vfp-border-line-weak vfp-flex vfp-flex-col vfp-shadow-2xl vfp-transition-transform vfp-duration-300"
        :style="{ transform: pdfState.showOutline ? 'translateX(0)' : 'translateX(-100%)' }"
      >
        <div class="vfp-flex vfp-items-center vfp-justify-between vfp-px-4 vfp-py-3 vfp-border-b vfp-border-line-weak vfp-flex-shrink-0">
          <span class="vfp-text-fg-primary vfp-font-medium vfp-text-sm">{{ t('toolbar.outline') }}</span>
          <button
            @click="pdfCtrl.setShowOutline(false)"
            class="vfp-text-fg-tertiary hover:vfp-text-fg-primary vfp-transition-colors"
          >
            <X class="vfp-w-4 vfp-h-4" />
          </button>
        </div>
        <div
          class="vfp-flex-1 vfp-overflow-y-auto vfp-py-4 vfp-px-1 outline-items"
          v-html="outlineHtml"
          @click="onOutlineClick"
        />
      </div>
      <div
        class="vfp-flex-1 vfp-transition-opacity vfp-duration-300"
        @click="pdfCtrl.setShowOutline(false)"
      />
    </div>

    <div
      ref="scrollContainerRef"
      class="vfp-pdf-container vfp-w-full vfp-h-full vfp-overflow-auto"
    >
      <RendererError v-if="pdfState.error" :message="pdfState.error" />

      <div v-if="!pdfState.error && (pdfState.loading || !pdfState.initialPageReady)" class="vfp-renderer-loading">
        <div class="vfp-renderer-loading-content">
          <div class="vfp-renderer-spinner" />
          <span class="vfp-renderer-loading-text">{{ t('common.loading') }}</span>
        </div>
      </div>

      <div
        v-if="!pdfState.error"
        class="vfp-flex vfp-flex-col vfp-items-center"
        :style="{ visibility: pdfState.loading || !pdfState.initialPageReady ? 'hidden' : 'visible' }"
      >
        <div class="pdf-pages vfp-flex vfp-flex-col vfp-gap-4" />
      </div>
    </div>
  </div>
</template>
