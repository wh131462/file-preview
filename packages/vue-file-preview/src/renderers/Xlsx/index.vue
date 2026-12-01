<script setup lang="ts">
import {
  PreviewError,
  translateError,
  buildSheetState,
  getSheetNames,
  resolveSheetIndex,
  type EmptyHintMode,
  type NamedSheet,
  type RendererEventSource,
  type XlsxController,
  type XlsxSheetState,
} from '@eternalheart/file-preview-core';
import type { RendererHandle } from '../base.types';
import type { ToolbarGroup } from '../toolbar.types';

import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import ExcelJS from 'exceljs';
import Spreadsheet from 'x-data-spreadsheet';
import {
  convertLegacyXlsToSpreadsheetData,
  convertWorkbookToSpreadsheetData,
  getSpreadsheetRowCount,
  isLegacyXls,
  normalizeExcelBuffer,
  parseLegacyXls,
  type XSheetData,
} from '@eternalheart/file-preview-core';
import { useTranslator } from '../../composables/useTranslator';
import { useFetcher } from '../../composables/useRequest';
import { usePreviewEvents } from '../../composables/usePreviewEvents';
import { useRendererBridge } from '../../composables/useRendererBridge';
import RendererError from '../RendererError.vue';

async function loadXlsxWorkbook(data: Uint8Array): Promise<ExcelJS.Workbook> {
  try {
    return await new ExcelJS.Workbook().xlsx.load(data.slice().buffer as ArrayBuffer);
  } catch (error) {
    if (error instanceof TypeError && /sheets/i.test(error.message)) {
      throw new PreviewError('xlsx.invalid_format');
    }
    throw error;
  }
}

const props = defineProps<{
  url: string;
  /** 保留通用预览参数；空 Excel 始终展示默认工作簿。 */
  emptyHint?: EmptyHintMode;
  /** 受控的当前 sheet 名（优先于 activeSheetIndex） */
  activeSheetName?: string;
  /** 受控的当前 sheet 下标 */
  activeSheetIndex?: number;
}>();

/**
 * x-data-spreadsheet 未公开活动 sheet API，切换只能通过底部栏完成。
 * 这里集中声明用到的内部结构，避免把私有字段散落到业务逻辑里。
 */
interface SpreadsheetBottombar {
  swapFunc: (index: number) => void;
  clickSwap2: (item: unknown) => void;
  items: unknown[];
}

interface SpreadsheetInternals {
  bottombar: SpreadsheetBottombar | null;
}

const { t } = useTranslator();
const fetcher = useFetcher();
const reporter = usePreviewEvents();

const loading = ref(true);
const error = ref<string | null>(null);
const containerRef = ref<HTMLDivElement | null>(null);

let spreadsheet: Spreadsheet | null = null;
let sheetData: XSheetData[] | null = null;
let sheetList: NamedSheet[] = [];
let rowLen = 100;
let sheetState: XlsxSheetState = { sheets: [], sheetName: '', sheetIndex: 0 };
/** 渲染前收到的切换意图，挂载/重建后应用一次 */
let pendingTarget: { name?: string; index?: number } | null = null;
/** 重建前记录的 sheet 名，用于 resize 后保持位置 */
let preservedSheetName: string | null = null;
let nextSwapSource: RendererEventSource | null = null;
let applyingFromApi = false;
let forceEmitOnNextSwap = false;
let silentSwapOnce = false;
let emittedInitGeneration = -1;
let resizeObserver: ResizeObserver | null = null;
let resizeTimeout: number | null = null;
let lastDimensions = { width: 0, height: 0 };

const getInternals = (): SpreadsheetInternals | null =>
  spreadsheet as unknown as SpreadsheetInternals | null;

const emitSheetChange = (source: RendererEventSource) => {
  bridge.emit('xlsx:sheet-change', { ...sheetState, sheets: [...sheetState.sheets] }, source);
};

const setSheetIndex = (index: number): boolean => {
  const next = buildSheetState(sheetList, index);
  const changed =
    next.sheetIndex !== sheetState.sheetIndex || next.sheetName !== sheetState.sheetName;
  sheetState = next;
  return changed;
};

/** 底部标签切换（用户点击或程序触发的 clickSwap2）统一走这里 */
const handleSwap = (index: number) => {
  const changed = setSheetIndex(index);
  const source: RendererEventSource = nextSwapSource ?? (applyingFromApi ? 'api' : 'user');
  const force = forceEmitOnNextSwap;
  const silent = silentSwapOnce;
  nextSwapSource = null;
  forceEmitOnNextSwap = false;
  silentSwapOnce = false;
  if (silent) return;
  if (!changed && !force) return;
  emitSheetChange(source);
};

/** 每代只派发一次初始状态（首屏在 rendered 之后调用） */
const emitInitialOnce = () => {
  const generation = bridge.getGeneration();
  if (emittedInitGeneration === generation) return;
  emittedInitGeneration = generation;
  emitSheetChange('init');
};

const activateSheet = (
  index: number,
  source: RendererEventSource,
  options: { force?: boolean; silent?: boolean } = {},
): boolean => {
  const internals = getInternals();
  if (!internals?.bottombar) return false;
  if (index < 0 || index >= internals.bottombar.items.length) return false;

  nextSwapSource = source;
  forceEmitOnNextSwap = Boolean(options.force);
  silentSwapOnce = Boolean(options.silent);
  applyingFromApi = source === 'api';
  try {
    internals.bottombar.clickSwap2(internals.bottombar.items[index]);
  } finally {
    applyingFromApi = false;
    nextSwapSource = null;
    forceEmitOnNextSwap = false;
    silentSwapOnce = false;
  }
  return true;
};

const applyTarget = (
  target: { name?: string; index?: number },
  source: RendererEventSource,
  force = false,
): void => {
  const index = resolveSheetIndex(sheetList, target);
  if (index < 0) {
    // 控件未就绪或目标不存在：记录意图，待挂载后应用；不存在时静默忽略
    if (sheetList.length === 0) pendingTarget = target;
    return;
  }
  if (!force && index === sheetState.sheetIndex) return;
  activateSheet(index, source, { force });
};

const controller: XlsxController = {
  kind: 'xlsx',
  setActiveSheet: (sheetName) => {
    applyTarget({ name: sheetName }, 'api', true);
  },
  setActiveSheetIndex: (index) => {
    applyTarget({ index }, 'api', true);
  },
  getSheetState: () => ({ ...sheetState, sheets: [...sheetState.sheets] }),
};

const bridge = useRendererBridge<XlsxSheetState>({
  id: 'xlsx',
  getState: () => ({ ...sheetState, sheets: [...sheetState.sheets] }),
  attach: (ctx) => {
    const bottombar = getInternals()?.bottombar;
    if (!bottombar) return;
    const original = bottombar.swapFunc;
    const wrapped = (index: number) => {
      original(index);
      handleSwap(index);
    };
    bottombar.swapFunc = wrapped;
    ctx.signal.addEventListener('abort', () => {
      if (bottombar.swapFunc === wrapped) bottombar.swapFunc = original;
    });
    return () => {
      if (bottombar.swapFunc === wrapped) bottombar.swapFunc = original;
    };
  },
  destroyNative: () => {
    if (containerRef.value) containerRef.value.innerHTML = '';
  },
  getController: () => controller,
});

const calculateDimensions = () => {
  if (!containerRef.value) return { width: 800, height: 600 };
  const rawWidth = containerRef.value.clientWidth;
  const rawHeight = containerRef.value.clientHeight;
  const width = rawWidth > 100 ? rawWidth : 800;
  const height = rawHeight > 100 ? rawHeight : 600;
  return { width, height };
};

const resolveInitialTarget = (): number => {
  if (pendingTarget) {
    const resolved = resolveSheetIndex(sheetList, pendingTarget);
    if (resolved >= 0) {
      pendingTarget = null;
      return resolved;
    }
  }
  if (preservedSheetName) {
    const resolved = resolveSheetIndex(sheetList, { name: preservedSheetName });
    if (resolved >= 0) return resolved;
  }
  return 0;
};

const mountSpreadsheet = ({ initial, preserveSheet = false }: { initial: boolean; preserveSheet?: boolean }) => {
  if (!containerRef.value || !sheetData) return;

  // 先销毁上一代控件（会清空容器），再创建新实例：
  // 否则 setNative 里的 destroyNative 会把刚创建好的新控件 DOM 一并清掉（resize 后黑屏）
  bridge.releaseNative();

  if (preserveSheet) preservedSheetName = sheetState.sheetName;

  containerRef.value.innerHTML = '';

  const { width, height } = calculateDimensions();
  const isMobile = width < 640;

  const s = new Spreadsheet(containerRef.value, {
    mode: 'read',
    showToolbar: false,
    showContextmenu: false,
    showGrid: true,
    row: {
      len: rowLen,
      height: 25,
    },
    col: {
      len: 26,
      width: isMobile ? 80 : 100,
      indexWidth: isMobile ? 40 : 60,
      minWidth: isMobile ? 40 : 60,
    },
    view: {
      height: () => height,
      width: () => width,
    },
  });

  s.loadData(sheetData as unknown as Record<string, unknown>);
  spreadsheet = s;

  const target = resolveInitialTarget();
  preservedSheetName = null;

  bridge.setNative(s, containerRef.value);
  if (target > 0) activateSheet(target, 'init', { silent: true });
  if (!initial) emitInitialOnce();
};

const loadExcel = async () => {
  reporter.begin(props.url);
  if (!containerRef.value) return;

  loading.value = true;
  error.value = null;
  preservedSheetName = null;

  try {
    const response = await fetcher.value(props.url, {
      mode: 'cors',
      credentials: 'omit',
      redirect: 'follow',
    });

    if (!response.ok) {
      if (response.status === 404) throw new Error(t.value('xlsx.not_found'));
      if (response.status === 403) throw new PreviewError('file.forbidden');
      throw new PreviewError('file.load_failed_status', { status: response.status });
    }

    const excelBuffer = normalizeExcelBuffer(await response.arrayBuffer());

    let data: XSheetData[];
    if (excelBuffer.byteLength === 0) {
      data = [{ name: 'Sheet1' }];
    } else if (isLegacyXls(excelBuffer)) {
      const legacyWorkbook = parseLegacyXls(excelBuffer);
      if (!legacyWorkbook || !Array.isArray(legacyWorkbook.sheets)) {
        throw new PreviewError('xlsx.invalid_legacy_data');
      }
      data = convertLegacyXlsToSpreadsheetData(legacyWorkbook);
    } else {
      data = convertWorkbookToSpreadsheetData(
        await loadXlsxWorkbook(excelBuffer),
      );
    }

    sheetData = data.length ? data : [{ name: 'Sheet1' }];
    sheetList = getSheetNames(sheetData).map((name) => ({ name }));
    sheetState = buildSheetState(sheetList, 0);
    // 保留渲染前收到的命令意图；受控参数优先
    const controlledTarget = resolveControlledTarget();
    if (controlledTarget) pendingTarget = controlledTarget;
    rowLen = getSpreadsheetRowCount(data);
    mountSpreadsheet({ initial: true });
    loading.value = false;
    reporter.ready();
    emitInitialOnce();
  } catch (err) {
    console.error(t.value('xlsx.parse_failed') + ':', err);
    let errorMsg = t.value('xlsx.parse_failed');
    if (err instanceof Error) errorMsg = translateError(t.value, err);
    error.value = errorMsg;
    loading.value = false;
    reporter.error(err);
  }
};

const resolveControlledTarget = (): { name?: string; index?: number } | null => {
  if (typeof props.activeSheetName === 'string' && props.activeSheetName) {
    return { name: props.activeSheetName };
  }
  if (typeof props.activeSheetIndex === 'number') {
    return { index: props.activeSheetIndex };
  }
  return null;
};

onMounted(() => {
  if (!containerRef.value) return;

  let isInitialRender = true;

  resizeObserver = new ResizeObserver(() => {
    if (isInitialRender) {
      isInitialRender = false;
      lastDimensions = calculateDimensions();
      return;
    }

    const newDimensions = calculateDimensions();
    const widthDiff = Math.abs(lastDimensions.width - newDimensions.width);
    const heightDiff = Math.abs(lastDimensions.height - newDimensions.height);

    if (widthDiff < 10 && heightDiff < 10) return;

    lastDimensions = newDimensions;

    if (resizeTimeout !== null) clearTimeout(resizeTimeout);

    resizeTimeout = window.setTimeout(() => {
      if (sheetData) mountSpreadsheet({ initial: false, preserveSheet: true });
    }, 500);
  });

  resizeObserver.observe(containerRef.value);

  setTimeout(() => {
    requestAnimationFrame(() => loadExcel());
  }, 100);
});

watch(
  () => props.url,
  (newUrl) => {
    // 只有 URL 有效时才加载（避免空字符串或已 revoke 的 blob URL）
    if (newUrl) loadExcel();
  }
);

// 受控 sheet：值变化时切换；同值不重复派发
watch(
  () => [props.activeSheetName, props.activeSheetIndex] as const,
  ([name, index]) => {
    if (typeof name === 'string' && name) {
      applyTarget({ name }, 'api');
      return;
    }
    if (typeof index === 'number') {
      applyTarget({ index }, 'api');
    }
  }
);

onBeforeUnmount(() => {
  if (resizeObserver) resizeObserver.disconnect();
  if (resizeTimeout !== null) clearTimeout(resizeTimeout);
  spreadsheet = null;
  sheetData = null;
  rowLen = 100;
  if (containerRef.value) containerRef.value.innerHTML = '';
});

const getToolbarGroups = (): ToolbarGroup[] => [];

defineExpose<RendererHandle>({
  getToolbarGroups,
});
</script>

<template>
  <div class="vfp-relative vfp-flex vfp-flex-col vfp-items-center vfp-w-full vfp-h-full">
    <div
      v-if="loading"
      class="vfp-renderer-overlay vfp-renderer-loading"
    >
      <div class="vfp-renderer-loading-content">
        <div class="vfp-renderer-spinner" />
        <p class="vfp-renderer-loading-text">{{ t('xlsx.loading') }}</p>
      </div>
    </div>

    <div v-if="error && !loading" class="vfp-renderer-overlay">
      <RendererError
        :message="t('xlsx.load_failed')"
        :detail="error"
      />
    </div>

    <div
      v-if="!error"
      ref="containerRef"
      class="xlsx-spreadsheet-container vfp-w-full vfp-h-full"
      :style="{ opacity: loading ? 0 : 1 }"
    />
  </div>
</template>
