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
import {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  forwardRef,
  useImperativeHandle,
} from 'react';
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
import { useTranslator } from '../../i18n/LocaleContext';
import { useFetcher } from '../../RequestContext';
import { usePreviewEvents } from '../../PreviewEventsContext';
import { useRendererBridge } from '../../RendererBridgeContext';
import { RendererError } from '../RendererError';
import type { RendererHandle } from '../base.types';

interface XlsxRendererProps {
  url: string;
  /** 保留通用预览参数；空 Excel 始终展示默认工作簿。 */
  emptyHint?: EmptyHintMode;
  /** 受控的当前 sheet 名（优先于 activeSheetIndex） */
  activeSheetName?: string;
  /** 受控的当前 sheet 下标 */
  activeSheetIndex?: number;
}

/**
 * x-data-spreadsheet 未公开活动 sheet API，切换只能通过底部栏完成。
 * 内部结构集中声明，避免把私有字段散落到业务逻辑里。
 */
interface SpreadsheetBottombar {
  swapFunc: (index: number) => void;
  clickSwap2: (item: unknown) => void;
  items: unknown[];
}

interface SpreadsheetInternals {
  bottombar: SpreadsheetBottombar | null;
}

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

export const XlsxRenderer = forwardRef<RendererHandle, XlsxRendererProps>(({
  url,
  activeSheetName,
  activeSheetIndex,
}, ref) => {
  const t = useTranslator();
  const fetcher = useFetcher();
  const reporter = usePreviewEvents();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const spreadsheetRef = useRef<Spreadsheet | null>(null);
  const sheetDataRef = useRef<XSheetData[] | null>(null);
  const sheetListRef = useRef<NamedSheet[]>([]);
  const sheetStateRef = useRef<XlsxSheetState>({ sheets: [], sheetName: '', sheetIndex: 0 });
  const pendingTargetRef = useRef<{ name?: string; index?: number } | null>(null);
  const preservedSheetNameRef = useRef<string | null>(null);
  const nextSwapSourceRef = useRef<RendererEventSource | null>(null);
  const applyingFromApiRef = useRef(false);
  const forceEmitOnNextSwapRef = useRef(false);
  const silentSwapOnceRef = useRef(false);
  const emittedInitGenerationRef = useRef(-1);
  // 受控值用 ref 读取，避免受控参数变化触发整份文件重新加载
  const controlledRef = useRef({ activeSheetName, activeSheetIndex });
  controlledRef.current = { activeSheetName, activeSheetIndex };
  const rowLenRef = useRef(100);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const resizeTimeoutRef = useRef<number | null>(null);
  const lastDimensionsRef = useRef({ width: 0, height: 0 });

  const calculateDimensions = useCallback(() => {
    if (!containerRef.current) return { width: 800, height: 600 };
    const rawWidth = containerRef.current.clientWidth;
    const rawHeight = containerRef.current.clientHeight;
    const width = rawWidth > 100 ? rawWidth : 800;
    const height = rawHeight > 100 ? rawHeight : 600;
    return { width, height };
  }, []);

  const getInternals = useCallback(
    (): SpreadsheetInternals | null =>
      spreadsheetRef.current as unknown as SpreadsheetInternals | null,
    [],
  );

  const setSheetIndex = useCallback((index: number): boolean => {
    const next = buildSheetState(sheetListRef.current, index);
    const previous = sheetStateRef.current;
    const changed =
      next.sheetIndex !== previous.sheetIndex || next.sheetName !== previous.sheetName;
    sheetStateRef.current = next;
    return changed;
  }, []);

  /** 底部标签切换（用户点击或程序触发的 clickSwap2）统一走这里 */
  const handleSwapRef = useRef<(index: number) => void>(() => {});

  const activateSheet = useCallback(
    (
      index: number,
      source: RendererEventSource,
      options: { force?: boolean; silent?: boolean } = {},
    ): boolean => {
      const bottombar = getInternals()?.bottombar;
      if (!bottombar) return false;
      if (index < 0 || index >= bottombar.items.length) return false;

      nextSwapSourceRef.current = source;
      forceEmitOnNextSwapRef.current = Boolean(options.force);
      silentSwapOnceRef.current = Boolean(options.silent);
      applyingFromApiRef.current = source === 'api';
      try {
        bottombar.clickSwap2(bottombar.items[index]);
      } finally {
        applyingFromApiRef.current = false;
        nextSwapSourceRef.current = null;
        forceEmitOnNextSwapRef.current = false;
        silentSwapOnceRef.current = false;
      }
      return true;
    },
    [getInternals],
  );

  const controllerRef = useRef<XlsxController | null>(null);

  const bridge = useRendererBridge<XlsxSheetState>({
    id: 'xlsx',
    getState: () => ({ ...sheetStateRef.current, sheets: [...sheetStateRef.current.sheets] }),
    attach: (ctx) => {
      const bottombar = getInternals()?.bottombar;
      if (!bottombar) return;
      const original = bottombar.swapFunc;
      const wrapped = (index: number) => {
        original(index);
        handleSwapRef.current(index);
      };
      bottombar.swapFunc = wrapped;
      const restore = () => {
        if (bottombar.swapFunc === wrapped) bottombar.swapFunc = original;
      };
      ctx.signal.addEventListener('abort', restore);
      return () => {
        ctx.signal.removeEventListener('abort', restore);
        restore();
      };
    },
    destroyNative: () => {
      if (containerRef.current) containerRef.current.innerHTML = '';
      spreadsheetRef.current = null;
    },
    getController: () => controllerRef.current,
  });

  const emitSheetChange = useCallback(
    (source: RendererEventSource) => {
      bridge.emit(
        'xlsx:sheet-change',
        { ...sheetStateRef.current, sheets: [...sheetStateRef.current.sheets] },
        source,
      );
    },
    [bridge],
  );

  const handleSwap = useCallback(
    (index: number) => {
      const changed = setSheetIndex(index);
      const source: RendererEventSource =
        nextSwapSourceRef.current ?? (applyingFromApiRef.current ? 'api' : 'user');
      const force = forceEmitOnNextSwapRef.current;
      const silent = silentSwapOnceRef.current;
      nextSwapSourceRef.current = null;
      forceEmitOnNextSwapRef.current = false;
      silentSwapOnceRef.current = false;
      if (silent) return;
      if (!changed && !force) return;
      emitSheetChange(source);
    },
    [emitSheetChange, setSheetIndex],
  );
  handleSwapRef.current = handleSwap;

  /** 每代只派发一次初始状态（首屏在 rendered 之后调用） */
  const emitInitialOnce = useCallback(() => {
    const generation = bridge.getGeneration();
    if (emittedInitGenerationRef.current === generation) return;
    emittedInitGenerationRef.current = generation;
    emitSheetChange('init');
  }, [bridge, emitSheetChange]);

  const applyTarget = useCallback(
    (target: { name?: string; index?: number }, source: RendererEventSource, force = false) => {
      const index = resolveSheetIndex(sheetListRef.current, target);
      if (index < 0) {
        // 控件未就绪时记录意图；目标不存在时静默忽略
        if (sheetListRef.current.length === 0) pendingTargetRef.current = target;
        return;
      }
      if (!force && index === sheetStateRef.current.sheetIndex) return;
      activateSheet(index, source, { force });
    },
    [activateSheet],
  );

  useMemo(() => {
    controllerRef.current = {
      kind: 'xlsx',
      setActiveSheet: (sheetName) => applyTarget({ name: sheetName }, 'api', true),
      setActiveSheetIndex: (index) => applyTarget({ index }, 'api', true),
      getSheetState: () => ({
        ...sheetStateRef.current,
        sheets: [...sheetStateRef.current.sheets],
      }),
    };
  }, [applyTarget]);

  const mountSpreadsheet = useCallback(
    ({ initial, preserveSheet = false }: { initial: boolean; preserveSheet?: boolean }) => {
      if (!containerRef.current || !sheetDataRef.current) return;

      // 先销毁上一代控件（会清空容器），再创建新实例，避免 destroyNative 清掉新控件
      bridge.releaseNative();

      if (preserveSheet) preservedSheetNameRef.current = sheetStateRef.current.sheetName;

      containerRef.current.innerHTML = '';

      const { width, height } = calculateDimensions();
      const isMobile = width < 640;

      const s = new Spreadsheet(containerRef.current, {
        mode: 'read',
        showToolbar: false,
        showContextmenu: false,
        showGrid: true,
        row: {
          len: rowLenRef.current,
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

      s.loadData(sheetDataRef.current as unknown as Record<string, unknown>);
      spreadsheetRef.current = s;

      // 目标 sheet：待应用意图 > 重建前状态 > 第一个
      let target = 0;
      const pending = pendingTargetRef.current;
      if (pending) {
        const resolved = resolveSheetIndex(sheetListRef.current, pending);
        if (resolved >= 0) {
          target = resolved;
          pendingTargetRef.current = null;
        }
      } else if (preservedSheetNameRef.current) {
        const resolved = resolveSheetIndex(sheetListRef.current, {
          name: preservedSheetNameRef.current,
        });
        if (resolved >= 0) target = resolved;
      }
      preservedSheetNameRef.current = null;

      bridge.setNative(s, containerRef.current);
      if (target > 0) activateSheet(target, 'init', { silent: true });
      if (!initial) emitInitialOnce();
    },
    [activateSheet, bridge, calculateDimensions, emitInitialOnce],
  );

  // 监听容器尺寸变化
  useEffect(() => {
    if (!containerRef.current) return;

    let isInitialRender = true;

    const updateDimensions = () => {
      if (isInitialRender) {
        isInitialRender = false;
        lastDimensionsRef.current = calculateDimensions();
        return;
      }

      const newDimensions = calculateDimensions();
      const lastDimensions = lastDimensionsRef.current;
      const widthDiff = Math.abs(lastDimensions.width - newDimensions.width);
      const heightDiff = Math.abs(lastDimensions.height - newDimensions.height);

      if (widthDiff < 10 && heightDiff < 10) return;

      lastDimensionsRef.current = newDimensions;

      if (resizeTimeoutRef.current) {
        clearTimeout(resizeTimeoutRef.current);
      }

      resizeTimeoutRef.current = window.setTimeout(() => {
        if (sheetDataRef.current) {
          mountSpreadsheet({ initial: false, preserveSheet: true });
        }
      }, 500);
    };

    resizeObserverRef.current = new ResizeObserver(() => {
      updateDimensions();
    });

    resizeObserverRef.current.observe(containerRef.current);

    return () => {
      if (resizeObserverRef.current) {
        resizeObserverRef.current.disconnect();
      }
      if (resizeTimeoutRef.current) {
        clearTimeout(resizeTimeoutRef.current);
      }
    };
  }, [calculateDimensions, mountSpreadsheet]);

  useEffect(() => {
    // 只有 URL 有效时才加载（避免空字符串或已 revoke 的 blob URL）
    if (!url) return;

    let isMounted = true;

    const loadExcel = async () => {
      if (!containerRef.current) return;
      reporter.begin(url);

      setLoading(true);
      setError(null);
      preservedSheetNameRef.current = null;

      try {
        const response = await fetcher(url, {
          mode: 'cors',
          credentials: 'omit',
          redirect: 'follow',
        });

        if (!response.ok) {
          if (response.status === 404) {
            throw new Error(t('xlsx.not_found'));
          } else if (response.status === 403) {
            throw new PreviewError('file.forbidden');
          } else {
            throw new PreviewError('file.load_failed_status', { status: response.status });
          }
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

        if (!isMounted) return;

        sheetDataRef.current = data.length ? data : [{ name: 'Sheet1' }];
        sheetListRef.current = getSheetNames(sheetDataRef.current).map((name) => ({ name }));
        sheetStateRef.current = buildSheetState(sheetListRef.current, 0);
        rowLenRef.current = getSpreadsheetRowCount(data);

        const controlledName =
          typeof controlledRef.current.activeSheetName === 'string' &&
          controlledRef.current.activeSheetName
            ? controlledRef.current.activeSheetName
            : undefined;
        const controlledIndex =
          typeof controlledRef.current.activeSheetIndex === 'number'
            ? controlledRef.current.activeSheetIndex
            : undefined;
        // 保留渲染前收到的命令意图；受控参数优先
        if (controlledName) pendingTargetRef.current = { name: controlledName };
        else if (controlledIndex !== undefined) {
          pendingTargetRef.current = { index: controlledIndex };
        }

        // 挂载 x-data-spreadsheet
        mountSpreadsheet({ initial: true });

        setLoading(false);
        reporter.ready();
        emitInitialOnce();
      } catch (err) {
        if (isMounted) {
          console.error(t('xlsx.parse_failed') + ':', err);
          let errorMsg = t('xlsx.parse_failed');
          if (err instanceof Error) {
            errorMsg = translateError(t, err);
          }
          setError(errorMsg);
          setLoading(false);
          reporter.error(err);
        }
      }
    };

    const timer = setTimeout(() => {
      requestAnimationFrame(() => {
        loadExcel();
      });
    }, 100);

    return () => {
      isMounted = false;
      clearTimeout(timer);
      sheetDataRef.current = null;
      sheetListRef.current = [];
      sheetStateRef.current = { sheets: [], sheetName: '', sheetIndex: 0 };
      rowLenRef.current = 100;
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, [url, mountSpreadsheet, fetcher, reporter, t, emitInitialOnce]);

  // 受控 sheet：值变化时切换；同值不重复派发
  useEffect(() => {
    if (typeof activeSheetName === 'string' && activeSheetName) {
      applyTarget({ name: activeSheetName }, 'api');
      return;
    }
    if (typeof activeSheetIndex === 'number') {
      applyTarget({ index: activeSheetIndex }, 'api');
    }
  }, [activeSheetName, activeSheetIndex, applyTarget]);

  // 暴露接口给父组件
  useImperativeHandle(ref, () => ({
    getToolbarGroups: () => [],
  }), []);

  return (
    <div className="rfp-relative rfp-flex rfp-flex-col rfp-items-center rfp-w-full rfp-h-full">
      {/* 加载状态 */}
      {loading && (
        <div className="rfp-renderer-overlay rfp-renderer-loading">
          <div className="rfp-renderer-loading-content">
            <div className="rfp-renderer-spinner" />
            <p className="rfp-renderer-loading-text">{t('xlsx.loading')}</p>
          </div>
        </div>
      )}

      {/* 错误状态 */}
      {error && !loading && (
        <div className="rfp-renderer-overlay">
          <RendererError message={t('xlsx.load_failed')} detail={error} />
        </div>
      )}

      {/* Spreadsheet 容器 */}
      {!error && (
        <div
          ref={containerRef}
          className="xlsx-spreadsheet-container rfp-w-full rfp-h-full"
          style={{ opacity: loading ? 0 : 1 }}
        />
      )}
    </div>
  );
});
