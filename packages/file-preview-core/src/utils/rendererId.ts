import type { FileType } from '../types';
import type { RendererId } from '../renderer-bridge/types';

/** 文件类型到渲染器标识的覆盖映射（xls 复用 xlsx 渲染器）。 */
const RENDERER_ID_OVERRIDES: Partial<Record<FileType, RendererId>> = {
  xls: 'xlsx',
};

/**
 * 把文件类型映射为渲染器标识。
 * 宿主订阅事件与传受控参数时统一用渲染器标识，`xlsx` / `xls` 得到同一个 id。
 */
export function getRendererId(fileType: FileType): RendererId {
  return RENDERER_ID_OVERRIDES[fileType] ?? (fileType as RendererId);
}
