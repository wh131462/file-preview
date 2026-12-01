import type { XlsxSheetState } from '../renderer-bridge/types';

/** 只依赖 name 的最小工作表形状，便于测试与复用。 */
export interface NamedSheet {
  name: string;
}

/** 按工作簿顺序提取工作表名列表。 */
export function getSheetNames(sheets: readonly NamedSheet[]): string[] {
  return sheets.map((sheet) => sheet.name);
}

/**
 * 解析目标 sheet 下标。
 * `name` 优先于 `index`；找不到或越界返回 -1（调用方自行决定忽略或回退）。
 */
export function resolveSheetIndex(
  sheets: readonly NamedSheet[],
  target: { name?: string | undefined; index?: number | undefined },
): number {
  if (sheets.length === 0) return -1;

  if (typeof target.name === 'string' && target.name.length > 0) {
    const byName = sheets.findIndex((sheet) => sheet.name === target.name);
    if (byName >= 0) return byName;
    // name 明确给出但不存在：不再回退到 index，交由调用方忽略该次切换
    return -1;
  }

  if (typeof target.index === 'number' && Number.isInteger(target.index)) {
    if (target.index >= 0 && target.index < sheets.length) return target.index;
  }

  return -1;
}

/** 构建状态快照；下标越界时收敛到合法区间。 */
export function buildSheetState(
  sheets: readonly NamedSheet[],
  sheetIndex: number,
): XlsxSheetState {
  if (sheets.length === 0) {
    return { sheets: [], sheetName: '', sheetIndex: 0 };
  }
  const index = Math.min(Math.max(sheetIndex, 0), sheets.length - 1);
  const names = getSheetNames(sheets);
  return { sheets: names, sheetName: names[index] ?? '', sheetIndex: index };
}
