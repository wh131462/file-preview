import { useEffect, useRef } from 'react';
import { resolveKeyboardNavAction } from '@eternalheart/file-preview-core';

export interface UseKeyboardNavigationParams {
  mode: 'modal' | 'embed';
  currentIndex: number;
  totalFiles: number;
  onNavigate?: (index: number) => void;
  onClose?: () => void;
  loopNavigation?: boolean;
  rootRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * 键盘导航 hook
 * - modal 模式：监听 window 的 keydown 事件
 * - embed 模式：仅监听根容器的 keydown 事件（需要容器获得焦点）
 */
export function useKeyboardNavigation({
  mode,
  currentIndex,
  totalFiles,
  onNavigate,
  onClose,
  loopNavigation = false,
  rootRef,
}: UseKeyboardNavigationParams): void {
  const handlersRef = useRef({ onNavigate, onClose });

  useEffect(() => {
    handlersRef.current = { onNavigate, onClose };
  }, [onNavigate, onClose]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const action = resolveKeyboardNavAction(e.key, {
        mode,
        currentIndex,
        totalFiles,
        loopNavigation,
      });
      if (!action) return;
      if (action.type === 'close') {
        handlersRef.current.onClose?.();
      } else {
        handlersRef.current.onNavigate?.(action.index);
      }
    };

    if (mode === 'modal') {
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    } else {
      const el = rootRef?.current;
      if (!el) return;
      el.addEventListener('keydown', handleKeyDown as EventListener);
      return () => el.removeEventListener('keydown', handleKeyDown as EventListener);
    }
  }, [mode, currentIndex, totalFiles, loopNavigation, rootRef]);
}
