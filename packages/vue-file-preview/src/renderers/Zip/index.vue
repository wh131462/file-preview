<script setup lang="ts">
import { PreviewError } from '@eternalheart/file-preview-core';
import type { PreviewErrorPayload, RendererEvent } from '@eternalheart/file-preview-core';
import { ref, computed, watch, onBeforeUnmount, defineAsyncComponent } from 'vue';
import type JSZip from 'jszip';
import {
  loadZip,
  listZipEntries,
  buildZipTree,
  readZipEntryBlob,
  inferMimeType,
  type ZipTreeNode,
} from '@eternalheart/file-preview-core';
import ResizableSplit from '../../components/ResizableSplit.vue';
import TreeItem from './TreeItem.vue';
import { useTranslator } from '../../composables/useTranslator';
import { useFetcher } from '../../composables/useRequest';
import { usePreviewEvents } from '../../composables/usePreviewEvents';
import { useRendererBridge, useRendererEventForwarder } from '../../composables/useRendererBridge';
import RendererError from '../RendererError.vue';
import { ToolbarEventEmitter } from '../base.types';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';

export interface ZipToolbarStats {
  files: number;
  dirs: number;
  size: number;
}

// 懒加载 FilePreviewContent 以打破循环依赖
const LazyFilePreviewContent = defineAsyncComponent(
  () => import('../../FilePreviewContent.vue')
);

const props = withDefaults(defineProps<{
  url: string;
  /** ZIP 嵌套深度（由 FilePreviewContent 传入） */
  nestingDepth?: number;
}>(), {
  nestingDepth: 0,
});

const emitter = new ToolbarEventEmitter();

const { t } = useTranslator();
const fetcher = useFetcher();
const reporter = usePreviewEvents();

/** 内嵌预览失败时向容器文件上报 */
const onNestedError = (payload: PreviewErrorPayload) => {
  reporter.error(payload.error, payload.stage);
};

interface SelectedPreview {
  path: string;
  name: string;
  size: number;
  blobUrl: string;
}

interface HoverTipState {
  text: string;
  x: number;
  y: number;
}

const zip = ref<JSZip | null>(null);
const tree = ref<ZipTreeNode | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);
const expanded = ref<Set<string>>(new Set(['']));
const selected = ref<SelectedPreview | null>(null);
const previewLoading = ref(false);
const previewError = ref<string | null>(null);
const hoverTip = ref<HoverTipState | null>(null);
const splitRef = ref<InstanceType<typeof ResizableSplit> | null>(null);
const selectingPath = ref<string | null>(null);

const revokeCurrent = () => {
  if (selected.value?.blobUrl) URL.revokeObjectURL(selected.value.blobUrl);
};

const load = async () => {
  reporter.begin(props.url);
  revokeCurrent();
  selected.value = null;
  loading.value = true;
  error.value = null;
  try {
    const res = await fetcher.value(props.url);
    if (!res.ok) throw new PreviewError('common.load_failed');
    const buf = await res.arrayBuffer();
    const z = await loadZip(buf);
    const entries = listZipEntries(z);
    const root = buildZipTree(entries);
    zip.value = z;
    tree.value = root;
    const init = new Set<string>(['']);
    if (root.children) for (const c of root.children) if (c.isDir) init.add(c.path);
    expanded.value = init;
    reporter.ready();
  } catch (err) {
    console.error(err);
    error.value = t.value('zip.load_failed');
    reporter.error(err);
  } finally {
    loading.value = false;
  }
};

watch(() => props.url, (newUrl) => {
  // 只有 URL 有效时才加载（避免空字符串或已 revoke 的 blob URL）
  if (newUrl) load();
}, { immediate: true });
onBeforeUnmount(() => { revokeCurrent(); });

const totalStats = computed<ZipToolbarStats | null>(() => {
  if (!tree.value) return null;
  let files = 0, dirs = 0, size = 0;
  const walk = (n: ZipTreeNode) => {
    if (n.isDir) { if (n.path) dirs++; n.children?.forEach(walk); }
    else { files++; size += n.size; }
  };
  walk(tree.value);
  return { files, dirs, size };
});

// 通知工具栏变化
watch(totalStats, () => emitter.notify());

/** 外层 ZIP 渲染器也注册桥：宿主可读 zip 状态，内层事件经 forward 透传 */
interface ZipRendererState {
  files: number;
  dirs: number;
  size: number;
  selectedPath: string | null;
}

useRendererBridge<ZipRendererState>({
  id: 'zip',
  getState: () => {
    const stats = totalStats.value;
    return {
      files: stats?.files ?? 0,
      dirs: stats?.dirs ?? 0,
      size: stats?.size ?? 0,
      selectedPath: selected.value?.path ?? null,
    };
  },
  attach: () => {},
  destroyNative: () => {},
});

// 工具栏配置（对齐 React：返回空数组，不显示统计信息）
const getToolbarGroups = (): ToolbarGroup[] => [];

defineExpose<RendererHandle>({
  getToolbarGroups,
  onToolbarChange: (listener) => emitter.subscribe(listener),
});

const handleToggle = (path: string) => {
  const next = new Set(expanded.value);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  expanded.value = next;
};

const handleHover = (text: string, rect: DOMRect) => {
  const maxX = typeof window !== 'undefined' ? window.innerWidth - 328 : rect.right + 8;
  hoverTip.value = { text, x: Math.max(8, Math.min(rect.right + 8, maxX)), y: rect.top + rect.height / 2 };
};
const handleLeave = () => { hoverTip.value = null; };

const handleSelect = async (node: ZipTreeNode) => {
  if (!zip.value || node.isDir || selected.value?.path === node.path || selectingPath.value === node.path) return;
  selectingPath.value = node.path;
  revokeCurrent();
  selected.value = null;
  previewLoading.value = true;
  previewError.value = null;

  try {
    const mime = inferMimeType(node.name);
    const blob = await readZipEntryBlob(zip.value, node.path, mime !== 'application/octet-stream' ? mime : undefined);
    const blobUrl = URL.createObjectURL(blob);
    selected.value = { path: node.path, name: node.name, size: node.size, blobUrl };
    // 移动端切换到预览 tab
    splitRef.value?.switchTab('right');
  } catch (err) {
    console.error(err);
    previewError.value = t.value('zip.entry_read_failed');
    splitRef.value?.switchTab('right');
  } finally {
    previewLoading.value = false;
    if (selectingPath.value === node.path) selectingPath.value = null;
  }
};

// ── 嵌套预览的事件透传：带 path 转发到外层 Hub ──
const forwardRendererEvent = useRendererEventForwarder();
const innerContentRef = ref<{
  onAny: (callback: (event: RendererEvent) => void) => () => void;
} | null>(null);
let stopInnerRendererEvents: (() => void) | null = null;

const subscribeInnerRendererEvents = () => {
  stopInnerRendererEvents?.();
  stopInnerRendererEvents = null;
  const inner = innerContentRef.value;
  if (!inner) return;
  const path = selected.value?.path.split('/').filter(Boolean) ?? [];
  stopInnerRendererEvents = inner.onAny((event) => {
    forwardRendererEvent(
      path.length > 0 ? { ...event, path } : event,
    );
  });
};

watch(
  [innerContentRef, () => selected.value?.path],
  () => subscribeInnerRendererEvents(),
  { flush: 'post' },
);

onBeforeUnmount(() => {
  stopInnerRendererEvents?.();
  stopInnerRendererEvents = null;
});

/** 为嵌入的 FilePreviewContent 构建 files 数组 */
const previewFiles = computed(() => {
  if (!selected.value) return [];
  return [{ name: selected.value.name, url: selected.value.blobUrl, type: inferMimeType(selected.value.name) }];
});
</script>

<template>
  <div v-if="loading" class="vfp-renderer-loading">
    <div class="vfp-renderer-loading-content">
      <div class="vfp-renderer-spinner" />
      <span class="vfp-renderer-loading-text">{{ t('common.loading') }}</span>
    </div>
  </div>

  <RendererError v-else-if="error || !tree" :message="error || t('zip.parse_failed')" />

  <template v-else>
    <ResizableSplit
      ref="splitRef"
      :initial-left-width="280"
      :min-left-width="180"
      :max-left-width="560"
      storage-key="vfp-zip-split-left"
      mobile-tab-mode
      :left-tab-label="t('zip.file_tree')"
      :right-tab-label="t('toolbar.preview')"
    >
      <template #left>
        <div class="vfp-w-full vfp-h-full vfp-overflow-auto">
          <TreeItem
            v-for="child in tree.children || []"
            :key="child.path"
            :node="child"
            :depth="0"
            :selected-path="selected?.path ?? null"
            :expanded="expanded"
            @toggle="handleToggle"
            @select="handleSelect"
            @hover="handleHover"
            @leave="handleLeave"
          />
        </div>
      </template>

      <template #right>
        <div class="vfp-w-full vfp-h-full vfp-flex vfp-flex-col">
          <div v-if="previewLoading" class="vfp-renderer-loading vfp-flex-1">
            <div class="vfp-renderer-loading-content">
              <div class="vfp-renderer-spinner" />
              <span class="vfp-renderer-loading-text">{{ t('common.loading') }}</span>
            </div>
          </div>
          <div v-else-if="previewError" class="vfp-flex-1">
            <RendererError :message="previewError" />
          </div>
          <div v-else-if="!selected" class="vfp-flex-1 vfp-flex vfp-items-center vfp-justify-center vfp-text-fg-muted vfp-text-sm vfp-p-6">
            {{ t('zip.select_file') }}
          </div>
          <template v-else>
            <div class="vfp-flex-1 vfp-min-h-0 vfp-overflow-hidden vfp-flex vfp-relative vfp-z-0">
              <LazyFilePreviewContent
                ref="innerContentRef"
                mode="embed"
                :files="previewFiles"
                :current-index="0"
                :zip-nesting-depth="nestingDepth + 1"
                @error="onNestedError"
              />
            </div>
          </template>
        </div>
      </template>
    </ResizableSplit>

    <!-- 文件名 hover tooltip (teleport 到 body 避免被滚动区裁剪) -->
    <Teleport to="body">
      <div
        v-if="hoverTip"
        class="vfp-zip-tip"
        :style="{
          position: 'fixed',
          zIndex: 2147483647,
          pointerEvents: 'none',
          display: 'block',
          transform: 'translateY(-50%)',
          padding: '4px 8px',
          background: 'rgba(0, 0, 0, 0.85)',
          color: '#fff',
          fontSize: '12px',
          lineHeight: 1.5,
          borderRadius: '4px',
          whiteSpace: 'nowrap',
          maxWidth: 'min(320px, calc(100vw - 16px))',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)',
          left: hoverTip.x + 'px',
          top: hoverTip.y + 'px',
        }"
      >
        {{ hoverTip.text }}
      </div>
    </Teleport>
  </template>
</template>
