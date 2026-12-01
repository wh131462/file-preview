import { PreviewError } from '@eternalheart/file-preview-core';
import type {
  PreviewErrorPayload,
  PreviewRendererAccessor,
  RendererEvent,
} from '@eternalheart/file-preview-core';
import { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense, forwardRef, useImperativeHandle } from 'react';
import React from 'react';
import { createPortal } from 'react-dom';
import {
  Folder,
  FolderOpen,
  FileText,
  FileImage,
  FileCode,
  File as FileIcon,
  ChevronRight,
} from 'lucide-react';
import { RendererError } from '../RendererError';
import type { RendererHandle } from '../base.types';
import type JSZip from 'jszip';
import {
  loadZip,
  listZipEntries,
  buildZipTree,
  readZipEntryBlob,
  formatFileSize,
  getFileType,
  inferMimeType,
  type ZipTreeNode,
} from '@eternalheart/file-preview-core';
import { ResizableSplit, type ResizableSplitHandle } from '../../components/ResizableSplit';
import { useTranslator } from '../../i18n/LocaleContext';
import { useFetcher } from '../../RequestContext';
import { usePreviewEvents } from '../../PreviewEventsContext';
import { useRendererBridge, useRendererEventForwarder } from '../../RendererBridgeContext';

export interface ZipToolbarStats {
  files: number;
  dirs: number;
  size: number;
}

// 懒加载 FilePreviewContent 以打破循环依赖
const LazyFilePreviewContent = lazy(() =>
  import('../../FilePreviewContent').then(m => ({ default: m.FilePreviewContent }))
);

interface ZipRendererProps {
  url: string;
  /** ZIP 嵌套深度（由 FilePreviewContent 传入） */
  nestingDepth?: number;
  /** 解析完成后向外回报统计信息（files / dirs / size），供工具栏展示 */
  onStatsChange?: (stats: ZipToolbarStats | null) => void;
}

interface SelectedPreview {
  path: string;
  name: string;
  size: number;
  blobUrl: string;
}

/** 根据文件类型返回树节点图标 */
const resolveIcon = (name: string) => {
  const ft = getFileType({ id: '', name, url: '', type: '' });
  if (ft === 'image') return FileImage;
  if (ft === 'text' || ft === 'markdown' || ft === 'json' || ft === 'csv' || ft === 'xml' || ft === 'subtitle') {
    return name.endsWith('.md') || name.endsWith('.markdown') ? FileText : FileCode;
  }
  return FileIcon;
};

// ---------- Tooltip via portal ----------

interface HoverTipState {
  text: string;
  x: number;
  y: number;
}

// ---------- Tree item ----------

interface TreeItemProps {
  node: ZipTreeNode;
  depth: number;
  selectedPath: string | null;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  onSelect: (node: ZipTreeNode) => void;
  onHover: (text: string, rect: DOMRect) => void;
  onLeave: () => void;
}

const TreeItem: React.FC<TreeItemProps> = ({
  node,
  depth,
  selectedPath,
  expanded,
  onToggle,
  onSelect,
  onHover,
  onLeave,
}) => {
  const isOpen = expanded.has(node.path);
  const isSelected = selectedPath === node.path;
  const pad = { paddingLeft: `${depth * 14 + 10}px` };
  const handleEnter = (e: React.MouseEvent<HTMLElement>) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    onHover(node.name || '/', rect);
  };

  if (node.isDir) {
    return (
      <>
        <button
          type="button"
          onClick={() => onToggle(node.path)}
          onMouseEnter={handleEnter}
          onMouseLeave={onLeave}
          className="rfp-zip-tree-row rfp-w-full rfp-flex rfp-items-center rfp-gap-1.5 rfp-py-1.5 rfp-pr-2 rfp-text-left rfp-text-fg-secondary hover:rfp-bg-surface-1 rfp-text-sm"
          style={pad}
        >
          <ChevronRight
            className={`rfp-w-3.5 rfp-h-3.5 rfp-flex-shrink-0 rfp-transition-transform ${
              isOpen ? 'rfp-rotate-90' : ''
            }`}
          />
          {isOpen ? (
            <FolderOpen className="rfp-w-4 rfp-h-4 rfp-flex-shrink-0 rfp-text-amber-300/80" />
          ) : (
            <Folder className="rfp-w-4 rfp-h-4 rfp-flex-shrink-0 rfp-text-amber-300/80" />
          )}
          <span className="rfp-truncate rfp-flex-1 rfp-min-w-0">{node.name || '/'}</span>
        </button>
        {isOpen &&
          node.children?.map((child) => (
            <TreeItem
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              expanded={expanded}
              onToggle={onToggle}
              onSelect={onSelect}
              onHover={onHover}
              onLeave={onLeave}
            />
          ))}
      </>
    );
  }

  const Icon = resolveIcon(node.name);

  return (
    <button
      type="button"
      onClick={() => onSelect(node)}
      onMouseEnter={handleEnter}
      onMouseLeave={onLeave}
      className={`rfp-zip-tree-row rfp-w-full rfp-flex rfp-items-center rfp-gap-1.5 rfp-py-1.5 rfp-pr-2 rfp-text-left rfp-text-sm ${
        isSelected ? 'rfp-zip-file-row-selected' : 'rfp-text-fg-secondary hover:rfp-bg-surface-1'
      }`}
      style={pad}
    >
      <span className="rfp-w-3.5 rfp-h-3.5 rfp-flex-shrink-0" />
      <Icon className="rfp-w-4 rfp-h-4 rfp-flex-shrink-0 rfp-text-fg-tertiary" />
      <span className="rfp-flex-1 rfp-truncate rfp-min-w-0">{node.name}</span>
      <span className="rfp-text-xs rfp-text-fg-disabled rfp-flex-shrink-0 rfp-ml-2">
        {formatFileSize(node.size)}
      </span>
    </button>
  );
};

// ---------- Main Zip Renderer ----------

export const ZipRenderer = forwardRef<RendererHandle, ZipRendererProps>(({ url, nestingDepth = 0, onStatsChange }, ref) => {
  const t = useTranslator();
  const fetcher = useFetcher();
  const reporter = usePreviewEvents();
  const [zip, setZip] = useState<JSZip | null>(null);
  const [tree, setTree] = useState<ZipTreeNode | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['']));
  const [selected, setSelected] = useState<SelectedPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [hoverTip, setHoverTip] = useState<HoverTipState | null>(null);
  const onStatsChangeRef = useRef(onStatsChange);
  const splitRef = useRef<ResizableSplitHandle>(null);
  const selectingPathRef = useRef<string | null>(null);
  const selectionIdRef = useRef(0);

  useEffect(() => {
    onStatsChangeRef.current = onStatsChange;
  }, [onStatsChange]);

  useEffect(() => {
    // 只有 URL 有效时才加载（避免空字符串或已 revoke 的 blob URL）
    if (!url) return;

    let cancelled = false;
    const load = async () => {
      reporter.begin(url);
      try {
        setLoading(true);
        setError(null);
        const res = await fetcher(url);
        if (!res.ok) throw new PreviewError('common.load_failed');
        const buf = await res.arrayBuffer();
        const z = await loadZip(buf);
        if (cancelled) return;
        const entries = listZipEntries(z);
        const root = buildZipTree(entries);
        setZip(z);
        setTree(root);
        const init = new Set<string>(['']);
        if (root.children) {
          for (const c of root.children) if (c.isDir) init.add(c.path);
        }
        setExpanded(init);
        reporter.ready();
      } catch (err) {
        console.error(err);
        if (!cancelled) {
          setError(t('zip.load_failed'));
          reporter.error(err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    // StrictMode 的首次 cleanup 会在微任务前执行，避免重复加载 ZIP。
    Promise.resolve().then(() => {
      if (!cancelled) load();
    });
    return () => {
      cancelled = true;
    };
  }, [url, fetcher, t]);

  // 切换文件时回收 blob URL
  useEffect(() => {
    return () => {
      if (selected?.blobUrl) URL.revokeObjectURL(selected.blobUrl);
    };
  }, [selected]);

  useEffect(() => () => {
    selectionIdRef.current++;
    selectingPathRef.current = null;
  }, []);

  const totalStatsRef = useRef<ZipToolbarStats | null>(null);
  const selectedRef = useRef<SelectedPreview | null>(null);
  const totalStats = useMemo<ZipToolbarStats | null>(() => {
    if (!tree) return null;
    let files = 0;
    let dirs = 0;
    let size = 0;
    const walk = (n: ZipTreeNode) => {
      if (n.isDir) {
        if (n.path) dirs++;
        n.children?.forEach(walk);
      } else {
        files++;
        size += n.size;
      }
    };
    walk(tree);
    return { files, dirs, size };
  }, [tree]);

  // 外层 ZIP 渲染器也注册桥：宿主可读 zip 状态，内层事件经 forward 透传
  useRendererBridge<{
    files: number;
    dirs: number;
    size: number;
    selectedPath: string | null;
  }>({
    id: 'zip',
    getState: () => {
      const stats = totalStatsRef.current;
      return {
        files: stats?.files ?? 0,
        dirs: stats?.dirs ?? 0,
        size: stats?.size ?? 0,
        selectedPath: selectedRef.current?.path ?? null,
      };
    },
    attach: () => {},
    destroyNative: () => {},
  });

  totalStatsRef.current = totalStats;
  selectedRef.current = selected;

  // 向外回报 stats
  useEffect(() => {
    onStatsChangeRef.current?.(totalStats);
    return () => {
      onStatsChangeRef.current?.(null);
    };
  }, [totalStats]);

  const handleToggle = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handleHover = useCallback((text: string, rect: DOMRect) => {
    const maxX = typeof window !== 'undefined' ? window.innerWidth - 328 : rect.right + 8;
    setHoverTip({
      text,
      x: Math.max(8, Math.min(rect.right + 8, maxX)),
      y: rect.top + rect.height / 2,
    });
  }, []);

  const handleLeave = useCallback(() => {
    setHoverTip(null);
  }, []);

  const handleSelect = useCallback(
    async (node: ZipTreeNode) => {
      if (!zip || node.isDir || selectingPathRef.current === node.path) return;
      if (selected?.path === node.path) {
        setPreviewError(null);
        splitRef.current?.switchTab('right');
        return;
      }
      selectingPathRef.current = node.path;
      const selectionId = ++selectionIdRef.current;
      if (!selected) setPreviewLoading(true);
      setPreviewError(null);

      try {
        const mime = inferMimeType(node.name);
        const blob = await readZipEntryBlob(zip, node.path, mime !== 'application/octet-stream' ? mime : undefined);
        if (selectionIdRef.current !== selectionId) return;
        const blobUrl = URL.createObjectURL(blob);
        setSelected({ path: node.path, name: node.name, size: node.size, blobUrl });
        // 移动端切换到预览 tab
        splitRef.current?.switchTab('right');
      } catch (err) {
        console.error(err);
        if (selectionIdRef.current === selectionId) {
          setPreviewError(t('zip.entry_read_failed'));
          splitRef.current?.switchTab('right');
        }
      } finally {
        if (selectionIdRef.current === selectionId) {
          setPreviewLoading(false);
          selectingPathRef.current = null;
        }
      }
    },
    [zip, selected, t]
  );

  // Memoize files 数组以避免无限重新渲染
  const previewFiles = useMemo(() => {
    if (!selected) return [];
    return [{ name: selected.name, url: selected.blobUrl, type: inferMimeType(selected.name) }];
  }, [selected]);

  // ── 嵌套预览的事件透传：带 path 转发到外层 Hub ──
  const forwardRendererEvent = useRendererEventForwarder();
  const innerContentRef = useRef<PreviewRendererAccessor | null>(null);
  const [innerReady, setInnerReady] = useState(false);
  const setInnerContentRef = useCallback((node: PreviewRendererAccessor | null) => {
    innerContentRef.current = node;
    setInnerReady(Boolean(node));
  }, []);

  useEffect(() => {
    const inner = innerContentRef.current;
    if (!innerReady || !inner || !selected) return;
    const path = selected.path.split('/').filter(Boolean);
    return inner.onAny((event: RendererEvent) => {
      forwardRendererEvent(path.length > 0 ? { ...event, path } : event);
    });
  }, [innerReady, selected, forwardRendererEvent]);

  // 暴露接口给父组件（必须在 early return 之前调用）
  useImperativeHandle(ref, () => ({
    getToolbarGroups: () => [],
  }), []);

  if (loading) {
    return (
      <div className="rfp-renderer-loading">
        <div className="rfp-renderer-loading-content">
          <div className="rfp-renderer-spinner" />
          <span className="rfp-renderer-loading-text">{t('common.loading')}</span>
        </div>
      </div>
    );
  }

  if (error || !tree) {
    return <RendererError message={error || t('zip.parse_failed')} />;
  }

  // 左侧：文件树
  const leftPane = (
    <div className="rfp-w-full rfp-h-full rfp-overflow-auto">
      {tree.children?.map((child) => (
        <TreeItem
          key={child.path}
          node={child}
          depth={0}
          selectedPath={selected?.path ?? null}
          expanded={expanded}
          onToggle={handleToggle}
          onSelect={handleSelect}
          onHover={handleHover}
          onLeave={handleLeave}
        />
      ))}
    </div>
  );

  // 右侧：预览区
  const rightPane = (
    <div className="rfp-w-full rfp-h-full rfp-flex rfp-flex-col">
      {!selected && !previewLoading && !previewError && (
        <div className="rfp-flex-1 rfp-flex rfp-items-center rfp-justify-center rfp-text-fg-muted rfp-text-sm rfp-p-6">
          {t('zip.select_file')}
        </div>
      )}
      {!selected && previewLoading && (
        <div className="rfp-renderer-loading rfp-flex-1">
          <div className="rfp-renderer-loading-content">
            <div className="rfp-renderer-spinner" />
            <span className="rfp-renderer-loading-text">{t('common.loading')}</span>
          </div>
        </div>
      )}
      {previewError && (
        <div className="rfp-flex-1">
          <RendererError message={previewError} />
        </div>
      )}
      {selected && !previewError && (
        <>
          <div className="rfp-flex-1 rfp-min-h-0 rfp-overflow-hidden rfp-flex rfp-relative rfp-z-0">
            <Suspense
              fallback={
                <div className="rfp-renderer-loading rfp-flex-1">
                  <div className="rfp-renderer-loading-content">
                    <div className="rfp-renderer-spinner" />
                    <span className="rfp-renderer-loading-text">{t('common.loading')}</span>
                  </div>
                </div>
              }
            >
              <LazyFilePreviewContent
                ref={setInnerContentRef}
                mode="embed"
                files={previewFiles}
                currentIndex={0}
                zipNestingDepth={nestingDepth + 1}
                onError={(payload: PreviewErrorPayload) => reporter.error(payload.error, payload.stage)}
              />
            </Suspense>
          </div>
        </>
      )}
    </div>
  );

  return (
    <>
      <ResizableSplit
        ref={splitRef}
        left={leftPane}
        right={rightPane}
        initialLeftWidth={280}
        minLeftWidth={180}
        maxLeftWidth={560}
        storageKey="rfp-zip-split-left"
        mobileTabMode
        leftTabLabel={t('zip.file_tree')}
        rightTabLabel={t('toolbar.preview')}
      />
      {/* 文件名 hover tooltip（portal 到 body，避免被滚动区裁剪） */}
      {hoverTip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="rfp-zip-tip"
            style={{
              position: 'fixed',
              zIndex: 2147483647,
              pointerEvents: 'none',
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
              left: `${hoverTip.x}px`,
              top: `${hoverTip.y}px`,
              transform: 'translateY(-50%)',
            }}
          >
            {hoverTip.text}
          </div>,
          document.body
        )}
    </>
  );
});
