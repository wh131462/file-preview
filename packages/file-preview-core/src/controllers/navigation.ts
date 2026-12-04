import type { PreviewMode } from '../utils/previewMode';

export interface KeyboardNavParams {
  mode: PreviewMode;
  currentIndex: number;
  totalFiles: number;
  loopNavigation?: boolean;
}

export type KeyboardNavAction =
  | { type: 'close' }
  | { type: 'navigate'; index: number };

/**
 * 计算上一个可导航文件索引；无法继续向前时返回 null。
 */
export function getPreviousIndex(
  currentIndex: number,
  totalFiles: number,
  loopNavigation = false,
): number | null {
  if (totalFiles <= 1) return null;
  if (currentIndex > 0) return currentIndex - 1;
  return loopNavigation ? totalFiles - 1 : null;
}

/**
 * 计算下一个可导航文件索引；无法继续向后时返回 null。
 */
export function getNextIndex(
  currentIndex: number,
  totalFiles: number,
  loopNavigation = false,
): number | null {
  if (totalFiles <= 1) return null;
  if (currentIndex < totalFiles - 1) return currentIndex + 1;
  return loopNavigation ? 0 : null;
}

/**
 * 根据按键与当前文件导航状态解析对应的预览动作。
 */
export function resolveKeyboardNavAction(
  key: string,
  { mode, currentIndex, totalFiles, loopNavigation = false }: KeyboardNavParams,
): KeyboardNavAction | null {
  if (key === 'Escape' && mode === 'modal') {
    return { type: 'close' };
  }
  if (key === 'ArrowLeft') {
    const next = getPreviousIndex(currentIndex, totalFiles, loopNavigation);
    return next === null ? null : { type: 'navigate', index: next };
  }
  if (key === 'ArrowRight') {
    const next = getNextIndex(currentIndex, totalFiles, loopNavigation);
    return next === null ? null : { type: 'navigate', index: next };
  }
  if (key === 'Home' && totalFiles > 0 && currentIndex !== 0) {
    return { type: 'navigate', index: 0 };
  }
  if (key === 'End' && totalFiles > 0 && currentIndex !== totalFiles - 1) {
    return { type: 'navigate', index: totalFiles - 1 };
  }
  return null;
}
