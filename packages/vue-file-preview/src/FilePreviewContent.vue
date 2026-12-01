<script setup lang="ts">
import { ref, computed, watch, onMounted, onUpdated, onBeforeUnmount, toRef, provide, getCurrentInstance, onErrorCaptured } from 'vue';
import { X, Download } from 'lucide-vue-next';
import {
  normalizeFiles,
  getFileType,
  createFetcher,
  downloadFileWithFetcher,
  resolveShowClose,
  type PreviewFile,
  type PreviewFileInput,
  type Locale,
  type Messages,
  type Theme,
  type CustomRendererEventPayload,
  type RequestHandler,
  type RequestInitFactory,
  type ShouldFetchAsBlob,
  type FileLoader,
  resolveConsumableUrl,
  isInlineResourceUrl,
  type EmptyHintMode,
  type PreviewErrorPayload,
  type PreviewRenderedPayload,
  createRendererEventHub,
  createRendererBridge,
  getRendererId,
  type RendererHooks,
  type RendererProps,
  type RendererEvent,
  type RendererBridgeSpec,
  type PreviewRendererAccessor,
  type RendererController,
} from '@eternalheart/file-preview-core';
import type { CustomRenderer, CustomRendererContext } from './types';
import { provideLocale } from './composables/useTranslator';
import { provideResolvedTheme } from './composables/useResolvedTheme';
import { provideRequestContext, useResolvedUrl, warnDeprecatedRequestProps } from './composables/useRequest';
import { providePreviewEvents } from './composables/usePreviewEvents';
import { provideRendererBridge, type RendererBridgeProvider } from './composables/useRendererBridge';
import { useThemeMode } from './composables/useThemeMode';
import type { ToolbarGroup, ToolbarButtonItem, ToolbarTextItem } from './renderers/toolbar.types';
import type { RendererHandle } from './renderers/base.types';
import { BUILTIN_RENDERERS } from './renderers/registry';
// Unsupported 体量极小且每次回退都用，直接静态打包到主入口
import UnsupportedRenderer from './renderers/Unsupported/index.vue';
import RendererLoading from './renderers/RendererLoading.vue';
import NavArrows from './components/NavArrows.vue';

const MAX_ZIP_NESTING_DEPTH = 3;

interface Props {
  files: PreviewFileInput[];
  currentIndex: number;
  customRenderers?: CustomRenderer[];
  /** 运行模式: modal(弹窗) 或 embed(嵌入) */
  mode?: 'modal' | 'embed';
  /** ZIP 嵌套深度（内部使用），超过上限时不再递归渲染 ZIP */
  zipNestingDepth?: number;
  /** 语言 */
  locale?: Locale;
  /** 自定义翻译字典 */
  messages?: Partial<Record<Locale, Partial<Messages>>>;
  /** 无头模式：隐藏工具栏和导航箭头，仅渲染文件内容 */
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
  /**
   * 加载/渲染失败回调（与 `@error` 等价）。
   * 每次加载最多触发一次，payload 已由顶层补全 file/index/stage。
   */
  onError?: (payload: PreviewErrorPayload) => void;
  /**
   * 首屏内容可交互回调（与 `@rendered` 等价）。
   * 每次加载最多触发一次，payload 含 file/index/fileType/耗时。
   */
  onRendered?: (payload: PreviewRenderedPayload) => void;
  /** 是否显示关闭按钮，默认根据 mode 决定（modal: true, embed: false） */
  showClose?: boolean;
  /** 是否显示下载按钮，默认 true */
  showDownload?: boolean;
  /** 是否显示文件导航箭头，默认 true */
  showNavigation?: boolean;
  /** 是否循环导航文件，默认 false */
  loopNavigation?: boolean;
  /**
   * 空内容提示策略，默认 'auto'
   * - 'auto'：文本类（text/json）保持原生空白；结构化类型（xlsx/pptx）显示空提示
   * - 'always'：全部显示空提示，文案取 `messages['file.empty']`
   * - 'never'：一律保持空白
   */
  emptyHint?: EmptyHintMode;
  /**
   * 按渲染器传入受控参数（如 `{ xlsx: { activeSheetName: 'Sheet2' } }`）。
   * 与渲染器内置 props 合并，宿主无需为每个能力新增组件 prop。
   */
  rendererProps?: RendererProps;
  /**
   * 宿主按渲染器追加事件挂载逻辑，与内置 attach 共享同一事件通道。
   */
  rendererHooks?: RendererHooks;
}

const props = withDefaults(defineProps<Props>(), {
  customRenderers: () => [],
  mode: 'modal',
  zipNestingDepth: 0,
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

// 请求阶段失败出口：先占位，等事件通道创建后接管，避免 provide 顺序耦合
const requestErrorSink: { report: (url: string, error: unknown) => void } = {
  report: () => {},
};

// 同一组件内 inject 读不到自身 provide，返回值需显式传给 useResolvedUrl
const requestContext = provideRequestContext(() => ({
  loadFile: props.loadFile,
  requestInit: props.requestInit,
  requestHandler: props.requestHandler,
  shouldFetchAsBlob: props.shouldFetchAsBlob,
  onRequestError: (url, error) => requestErrorSink.report(url, error),
}));

const emit = defineEmits<{
  (e: 'navigate', index: number): void;
  (e: 'close'): void;
  (e: 'error', payload: PreviewErrorPayload): void;
  (e: 'rendered', payload: PreviewRenderedPayload): void;
  (e: 'custom-event', payload: CustomRendererEventPayload): void;
  (e: 'renderer-event', payload: RendererEvent): void;
}>();

const { t, locale } = provideLocale(toRef(props, 'locale'), toRef(props, 'messages'));

const resolvedTheme = useThemeMode(toRef(props, 'theme'));
provideResolvedTheme(resolvedTheme);

const contentRef = ref<HTMLDivElement | null>(null);
const rootRef = ref<HTMLDivElement | null>(null);

// 渲染器 ref 和工具栏事件订阅
const rendererRef = ref<RendererHandle | null>(null);
const rendererToolbarGroups = ref<ToolbarGroup[]>([]);
let unsubscribeToolbar: (() => void) | null = null;

const cleanupSubscription = () => {
  if (unsubscribeToolbar) {
    unsubscribeToolbar();
    unsubscribeToolbar = null;
  }
};

// 当渲染器变化时，重新订阅工具栏事件
watch(rendererRef, (newRenderer) => {
  cleanupSubscription();
  rendererToolbarGroups.value = [];

  if (!newRenderer) return;

  // 如果渲染器支持事件机制，订阅事件
  if (newRenderer.onToolbarChange) {
    unsubscribeToolbar = newRenderer.onToolbarChange(() => {
      rendererToolbarGroups.value = newRenderer.getToolbarGroups?.() ?? [];
    });
  }

  // 立即获取一次初始工具栏配置
  rendererToolbarGroups.value = newRenderer.getToolbarGroups?.() ?? [];
});

onBeforeUnmount(() => {
  cleanupSubscription();
});


// 标准化文件输入
const normalizedFiles = computed(() => normalizeFiles(props.files));

const currentFile = computed(() => normalizedFiles.value[props.currentIndex]);

// blob 预取失败出口：延迟绑定，避免与事件通道形成声明顺序依赖
let reportBlobError: (error: unknown) => void = () => {};

// 命中 shouldFetchAsBlob 时，把 file.url 转成 blob: URL 喂给 src 类 renderer
const resolvedUrl = useResolvedUrl(currentFile, (error) => reportBlobError(error), requestContext);

// 事件通道：渲染器上报口 + 顶层聚合（补 file/index、代次校验、去重）
const previewEvents = providePreviewEvents(
  () => ({
    file: currentFile.value,
    index: props.currentIndex,
    urls: [currentFile.value?.url ?? '', resolvedUrl.value].filter(Boolean),
  }),
  (payload) => emit('error', payload),
  (payload) => emit('rendered', payload),
);

reportBlobError = (error) => previewEvents.report(error, 'request');
requestErrorSink.report = (url, error) => {
  // blob 预取场景下 fetcher 收到的是原始 URL，按原 URL 校验代次
  if (!currentFile.value || url !== currentFile.value.url) return;
  previewEvents.report(error, 'request');
};

// 切换文件或换 URL 即进入新代次，允许再次上报（按稳定字段而非对象身份）
watch(
  () => `${props.currentIndex}|${currentFile.value?.url ?? ''}`,
  () => previewEvents.reset(),
);

// ── 渲染器事件桥：Content 级 Hub，跨文件切换与渲染器重建存活 ──
const rendererHub = createRendererEventHub({
  dev:
    (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV === true,
});

watch(
  [() => props.currentIndex, () => currentFile.value?.url ?? ''],
  () => {
    rendererHub.configure({
      file: currentFile.value ?? null,
      index: props.currentIndex,
    });
  },
  { immediate: true },
);

const rendererBridgeProvider: RendererBridgeProvider = {
  createBridge: <S,>(spec: RendererBridgeSpec<S>) => {
    const bridge = createRendererBridge(spec, {
      sink: rendererHub,
      getFile: () => currentFile.value ?? null,
      getHostAttach: () => props.rendererHooks?.[spec.id]?.attach,
      allocateGeneration: () => rendererHub.allocateGeneration(),
    });
    rendererHub.connect(bridge);
    return bridge;
  },
  forward: (event) => rendererHub.forward(event),
};
provideRendererBridge(rendererBridgeProvider);

// 组件事件 `renderer-event`：仅当宿主绑定了监听时转发，避免无订阅者的无效派发
const currentInstance = getCurrentInstance();
let stopRendererEventForward: (() => void) | null = null;
const syncRendererEventForwarding = () => {
  const bound = typeof currentInstance?.vnode.props?.onRendererEvent === 'function';
  if (bound && !stopRendererEventForward) {
    stopRendererEventForward = rendererHub.onAny((event) => emit('renderer-event', event));
  } else if (!bound && stopRendererEventForward) {
    stopRendererEventForward();
    stopRendererEventForward = null;
  }
};
onMounted(syncRendererEventForwarding);
onUpdated(syncRendererEventForwarding);
onBeforeUnmount(() => {
  stopRendererEventForward?.();
  rendererHub.dispose();
});

// 渲染器访问接口：直接挂在组件实例上（on / onAny / getState / getNativeInstance / getController）
const rendererAccessor: PreviewRendererAccessor = {
  on: rendererHub.on,
  onAny: rendererHub.onAny,
  getRendererId: () => rendererHub.getBridge()?.renderer ?? null,
  getState: rendererHub.getState,
  getNativeInstance: rendererHub.getNativeInstance,
  onNativeInstanceChange: rendererHub.onNativeInstanceChange,
  getController: <T extends RendererController = RendererController>() =>
    rendererHub.getController() as T | null,
};
defineExpose(rendererAccessor);


// 渲染期未捕获异常（自定义渲染器 / 内置渲染器 render 抛错）统一上报
onErrorCaptured((err) => {
  previewEvents.report(err, 'render');
  return true;
});

// 自定义渲染器匹配
const customRenderer = computed(() => {
  if (!currentFile.value) return null;
  return props.customRenderers.find((r) => r.test(currentFile.value!)) || null;
});

const customRendererComponent = computed(() => {
  if (!customRenderer.value || !currentFile.value) return null;
  return customRenderer.value.render(currentFile.value, customCtx.value);
});

const fileType = computed(() => (currentFile.value ? getFileType(currentFile.value) : 'unsupported'));

// 从注册表中查找匹配当前 fileType 的内置渲染器
const builtinRenderer = computed(() =>
  BUILTIN_RENDERERS.find((r) => r.fileType === fileType.value) ??
  (fileType.value === 'xls' ? BUILTIN_RENDERERS.find((r) => r.fileType === 'xlsx') : null) ??
  null,
);

// 计算传给内置渲染器的 props
const builtinRendererProps = computed(() => {
  if (!builtinRenderer.value || !currentFile.value) return {};
  const base = builtinRenderer.value.getProps({
    resolvedUrl: resolvedUrl.value,
    zipNestingDepth: props.zipNestingDepth,
    currentFile: currentFile.value,
    emptyHint: props.emptyHint,
  });
  // 宿主受控参数按渲染器合并；xls 与 xlsx 共用同一个渲染器 id
  const extra = props.rendererProps?.[getRendererId(fileType.value)];
  return extra ? { ...base, ...extra } : base;
});

// 自定义渲染器事件派发器：未绑定 @custom-event 时仍调用 emit（Vue 会安全忽略未声明监听）
const emitCustom = (name: string, payload?: unknown) => {
  if (!currentFile.value) return;
  const ev: CustomRendererEventPayload = { name, payload, file: currentFile.value };
  emit('custom-event', ev);
};

// 自定义渲染器上下文
const customCtx = computed<CustomRendererContext>(() => ({
  emit: emitCustom,
  t: t.value,
  theme: resolvedTheme.value,
  locale: locale.value,
  registerBridge: (spec) => rendererBridgeProvider.createBridge(spec),
}));

// 通过 provide 暴露给深层子组件 inject 使用
provide('file-preview:custom-ctx', customCtx);

// 图片加载后默认适应窗口（已禁用，改为手动点击"适应窗口"按钮）

// 键盘导航
const navigatePrevious = () => {
  const total = normalizedFiles.value.length;
  if (total <= 1) return;
  if (props.currentIndex > 0) {
    emit('navigate', props.currentIndex - 1);
  } else if (props.loopNavigation) {
    emit('navigate', total - 1);
  }
};

const navigateNext = () => {
  const total = normalizedFiles.value.length;
  if (total <= 1) return;
  if (props.currentIndex < total - 1) {
    emit('navigate', props.currentIndex + 1);
  } else if (props.loopNavigation) {
    emit('navigate', 0);
  }
};

const handleKeyDown = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && props.mode === 'modal') {
    emit('close');
  } else if (e.key === 'ArrowLeft') {
    navigatePrevious();
  } else if (e.key === 'ArrowRight') {
    navigateNext();
  } else if (
    e.key === 'Home' &&
    normalizedFiles.value.length > 0 &&
    props.currentIndex !== 0
  ) {
    emit('navigate', 0);
  } else if (
    e.key === 'End' &&
    normalizedFiles.value.length > 0 &&
    props.currentIndex !== normalizedFiles.value.length - 1
  ) {
    emit('navigate', normalizedFiles.value.length - 1);
  }
};

onMounted(() => {
  warnDeprecatedRequestProps({
    requestInit: props.requestInit,
    requestHandler: props.requestHandler,
    shouldFetchAsBlob: props.shouldFetchAsBlob,
  });
  if (props.mode === 'modal') {
    window.addEventListener('keydown', handleKeyDown);
  } else if (rootRef.value) {
    rootRef.value.addEventListener('keydown', handleKeyDown as EventListener);
  }
});

onBeforeUnmount(() => {
  if (props.mode === 'modal') {
    window.removeEventListener('keydown', handleKeyDown);
  } else if (rootRef.value) {
    rootRef.value.removeEventListener('keydown', handleKeyDown as EventListener);
  }
});


const fetcher = computed(() =>
  createFetcher({ requestInit: props.requestInit, requestHandler: props.requestHandler }),
);
const handleDownload = async () => {
  const file = currentFile.value;
  if (!file) return;
  if (props.onDownload) {
    await props.onDownload(file);
    return;
  }
  // 与 useResolvedUrl 保持一致：本地文件 / inline URL / 不支持类型不走 loadFile
  const canUseLoader = !!props.loadFile
    && !file.file
    && !isInlineResourceUrl(file.url)
    && getFileType(file) !== 'unsupported';
  // resolvedUrl 回退成原始 URL 说明上次解析失败，此时不能直接下载原始 URL（混合内容 / 跨域）
  const reusableUrl = canUseLoader && resolvedUrl.value && resolvedUrl.value !== file.url
    ? resolvedUrl.value
    : '';
  let tempRevoke: (() => void) | null = null;
  try {
    let downloadUrl = reusableUrl;
    if (!downloadUrl && canUseLoader && props.loadFile) {
      // 未解析或上次解析失败：重新走 loadFile（宿主代理 / 鉴权逻辑）
      const resolved = resolveConsumableUrl(
        await props.loadFile(file, { signal: new AbortController().signal }),
      );
      downloadUrl = resolved.url;
      tempRevoke = resolved.revoke;
    }
    await downloadFileWithFetcher(downloadUrl || resolvedUrl.value || file.url, file.name, fetcher.value);
  } catch (err) {
    console.error('[file-preview] download failed:', err);
  } finally {
    tempRevoke?.();
  }
};

const showCloseButton = computed(() =>
  resolveShowClose(props.mode, props.showClose),
);

// 工具栏配置 — 各 Renderer 自行通过 ref 暴露 getToolbarGroups 和 onToolbarChange
const toolGroups = computed(() => {
  if (customRenderer.value) {
    return (
      customRenderer.value.getToolbarGroups?.(currentFile.value!, customCtx.value) ?? []
    );
  }
  // 所有内置渲染器都通过事件驱动机制提供工具栏
  return rendererToolbarGroups.value;
});

// 操作组：下载、关闭（通用，不属于任何 Renderer）
const actionGroups = computed<ToolbarGroup[]>(() => {
  const groups: ToolbarGroup[] = [];
  if (props.showDownload) {
    groups.push({
      items: [
        { type: 'button', icon: Download, tooltip: t.value('common.download'), action: handleDownload },
      ],
    });
  }
  if (showCloseButton.value) {
    groups.push({
      items: [
        { type: 'button', icon: X, tooltip: t.value('common.close'), action: () => emit('close') },
      ],
    });
  }
  return groups;
});

const hasToolGroups = computed(() => toolGroups.value.length > 0);
</script>

<template>
  <div
    ref="rootRef"
    :tabindex="mode === 'embed' ? 0 : -1"
    :data-theme="resolvedTheme"
    class="vfp-relative vfp-w-full vfp-h-full vfp-flex vfp-flex-col vfp-overflow-hidden vfp-outline-none"
  >
    <!-- 顶部工具栏 -->
    <div
      v-if="!headless"
      class="vfp-relative vfp-flex-shrink-0 vfp-z-30 vfp-backdrop-blur-md vfp-border-b vfp-bg-surface-toolbar vfp-border-line"
      style="padding-top: env(safe-area-inset-top, 0px)"
    >
      <!-- 第一行: 文件名 + 桌面端工具按钮 -->
      <div class="vfp-flex vfp-items-center vfp-justify-between vfp-px-3 md:vfp-px-5 vfp-py-1.5 md:vfp-py-2.5">
        <!-- 左侧: 文件名 + 分页 -->
        <div class="vfp-flex vfp-items-center vfp-flex-1 vfp-min-w-0 vfp-mr-2 md:vfp-mr-3">
          <h2 class="vfp-font-medium vfp-text-xs md:vfp-text-sm vfp-truncate vfp-text-fg-primary">
            {{ currentFile?.name }}
          </h2>
          <span class="vfp-text-xs vfp-ml-2 vfp-flex-shrink-0 vfp-text-fg-muted">
            {{ currentIndex + 1 }}/{{ normalizedFiles.length }}
          </span>
        </div>

        <!-- 移动端: 仅下载 + 关闭 -->
        <div class="vfp-flex vfp-items-center vfp-gap-1 md:vfp-hidden vfp-flex-shrink-0">
          <template v-for="(group, gi) in actionGroups" :key="'m-action-' + gi">
            <template v-for="(item, ii) in group.items" :key="'m-action-' + gi + '-' + ii">
              <button
                v-if="item.type === 'button'"
                class="toolbar-btn"
                :class="{ active: (item as ToolbarButtonItem).active }"
                :data-tooltip="(item as ToolbarButtonItem).tooltip"
                :disabled="(item as ToolbarButtonItem).disabled"
                :aria-pressed="(item as ToolbarButtonItem).active"
                @click="(item as ToolbarButtonItem).action"
              >
                <component :is="(item as ToolbarButtonItem).icon" class="vfp-w-4 vfp-h-4" />
              </button>
            </template>
          </template>
        </div>

        <!-- 桌面端: 完整工具按钮 -->
        <div class="vfp-hidden md:vfp-flex vfp-items-center vfp-gap-1 vfp-flex-shrink-0">
          <template v-for="(group, gi) in toolGroups" :key="'d-tool-' + gi">
            <template v-for="(item, ii) in group.items" :key="'d-tool-' + gi + '-' + ii">
              <button
                v-if="item.type === 'button'"
                class="toolbar-btn"
                :class="{ active: (item as ToolbarButtonItem).active }"
                :data-tooltip="(item as ToolbarButtonItem).tooltip"
                :disabled="(item as ToolbarButtonItem).disabled"
                :aria-pressed="(item as ToolbarButtonItem).active"
                @click="(item as ToolbarButtonItem).action"
              >
                <component :is="(item as ToolbarButtonItem).icon" class="vfp-w-4 vfp-h-4" />
              </button>
              <span
                v-else-if="item.type === 'text'"
                class="vfp-text-xs vfp-text-center vfp-font-medium vfp-tabular-nums vfp-text-fg-tertiary"
                :style="{ minWidth: (item as ToolbarTextItem).minWidth || 'auto' }"
              >
                {{ (item as ToolbarTextItem).content }}
              </span>
            </template>
            <div v-if="gi < toolGroups.length - 1 || actionGroups.length > 0" class="vfp-w-px vfp-h-4 vfp-mx-1 vfp-bg-divide" />
          </template>
          <template v-for="(group, gi) in actionGroups" :key="'d-action-' + gi">
            <template v-for="(item, ii) in group.items" :key="'d-action-' + gi + '-' + ii">
              <button
                v-if="item.type === 'button'"
                class="toolbar-btn"
                :class="{ active: (item as ToolbarButtonItem).active }"
                :data-tooltip="(item as ToolbarButtonItem).tooltip"
                :disabled="(item as ToolbarButtonItem).disabled"
                :aria-pressed="(item as ToolbarButtonItem).active"
                @click="(item as ToolbarButtonItem).action"
              >
                <component :is="(item as ToolbarButtonItem).icon" class="vfp-w-4 vfp-h-4" />
              </button>
            </template>
          </template>
        </div>
      </div>

      <!-- 移动端第二行工具按钮 -->
      <div
        v-if="hasToolGroups"
        class="vfp-flex vfp-items-center vfp-gap-1 vfp-px-3 vfp-pb-1.5 vfp-overflow-x-auto scrollbar-hide md:vfp-hidden"
      >
        <template v-for="(group, gi) in toolGroups" :key="'m-tool-' + gi">
          <div v-if="gi > 0" class="vfp-w-px vfp-h-4 vfp-mx-0.5 vfp-bg-divide" />
          <template v-for="(item, ii) in group.items" :key="'m-tool-' + gi + '-' + ii">
            <button
              v-if="item.type === 'button'"
              class="toolbar-btn"
              :class="{ active: (item as ToolbarButtonItem).active }"
              :data-tooltip="(item as ToolbarButtonItem).tooltip"
              :disabled="(item as ToolbarButtonItem).disabled"
              :aria-pressed="(item as ToolbarButtonItem).active"
              @click="(item as ToolbarButtonItem).action"
            >
              <component :is="(item as ToolbarButtonItem).icon" class="vfp-w-4 vfp-h-4" />
            </button>
            <span
              v-else-if="item.type === 'text'"
              class="vfp-text-xs vfp-text-center vfp-font-medium vfp-tabular-nums vfp-text-fg-tertiary"
              :style="{ minWidth: (item as ToolbarTextItem).minWidth || 'auto' }"
            >
              {{ (item as ToolbarTextItem).content }}
            </span>
          </template>
        </template>
      </div>
    </div>

    <!-- 内容区域 -->
    <div
      ref="contentRef"
      class="vfp-isolate vfp-flex-1 vfp-flex vfp-items-center vfp-justify-center vfp-overflow-auto"
      :key="currentFile?.url"
    >
      <template v-if="currentFile">
        <component :is="customRendererComponent" v-if="customRendererComponent" :file="currentFile" :ctx="customCtx" />
        <template v-else>
          <!-- ZIP 嵌套深度超限：fallback 到 Unsupported -->
          <UnsupportedRenderer
            v-if="fileType === 'zip' && props.zipNestingDepth >= MAX_ZIP_NESTING_DEPTH"
            :file-name="currentFile.name"
            :file-type="currentFile.type"
            @download="handleDownload"
          />
          <!-- 取数尚未就绪（loadFile 托管 / blob 预取）：先展示加载态 -->
          <RendererLoading v-else-if="builtinRenderer && !resolvedUrl" />
          <!-- 从注册表查找匹配的渲染器 -->
          <component
            v-else-if="builtinRenderer"
            :is="builtinRenderer.component"
            ref="rendererRef"
            v-bind="builtinRendererProps"
          />
          <!-- 未匹配：fallback 到 UnsupportedRenderer -->
          <UnsupportedRenderer
            v-else
            :file-name="currentFile.name"
            :file-type="currentFile.type"
            @download="handleDownload"
          />
        </template>
      </template>
    </div>

    <!-- 左右导航箭头：state 隔离在 NavArrows 内部,避免 mousemove/timer 引起整树 patch -->
    <NavArrows
      v-if="!headless && showNavigation && normalizedFiles.length > 1"
      :container-ref="contentRef"
      :has-prev="loopNavigation || currentIndex > 0"
      :has-next="loopNavigation || currentIndex < normalizedFiles.length - 1"
      :reset-key="currentIndex"
      @prev="navigatePrevious"
      @next="navigateNext"
    />
  </div>
</template>

<style scoped>
.toolbar-btn {
  position: relative;
  padding: 0.5rem;
  border-radius: 0.375rem;
  transition: all 0.15s;
  user-select: none;
  color: var(--fp-fg-primary);
  background: transparent;
  border: 0;
  cursor: pointer;
}
@media (min-width: 768px) {
  .toolbar-btn {
    padding: 0.375rem;
  }
}
.toolbar-btn:hover {
  background: var(--fp-surface-2);
}
.toolbar-btn:active {
  background: var(--fp-surface-3);
}
.toolbar-btn.active,
.toolbar-btn.active:hover,
.toolbar-btn.active:active {
  background: var(--fp-surface-3);
}
.toolbar-btn:disabled {
  color: var(--fp-fg-disabled);
  cursor: not-allowed;
}
/* Tooltip */
.toolbar-btn[data-tooltip]::after {
  content: attr(data-tooltip);
  position: absolute;
  left: 50%;
  top: 100%;
  transform: translateX(-50%);
  margin-top: 10px;
  padding: 4px 8px;
  background: var(--fp-fg-primary);
  color: var(--fp-fg-inverse);
  font-size: 12px;
  line-height: 1.5;
  border-radius: 4px;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.2s, visibility 0.2s;
  z-index: 50;
}
.toolbar-btn[data-tooltip]::before {
  content: '';
  position: absolute;
  left: 50%;
  top: 100%;
  transform: translateX(-50%);
  margin-top: 2px;
  border: 4px solid transparent;
  border-bottom-color: var(--fp-fg-primary);
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.2s, visibility 0.2s;
  z-index: 50;
}
.toolbar-btn[data-tooltip]:hover::after,
.toolbar-btn[data-tooltip]:hover::before {
  opacity: 1;
  visibility: visible;
}

/* 移动端隐藏 tooltip */
@media (max-width: 1023px) {
  .toolbar-btn[data-tooltip]::after,
  .toolbar-btn[data-tooltip]::before {
    display: none !important;
  }
}
</style>
