// 内联 Worker，避免 core 产物被上层 React/Vue/Angular 包再次打包时丢失相对资源路径。
// 本模块只由 workerClient 动态导入：Worker base64（含 HEIC/RAW/PSD 解码库）随本模块
// 落入独立 chunk，不进入适配层主入口。
// @ts-ignore - Vite 虚拟模块，无类型声明
import AdvancedImageDecoderWorker from './imageDecoder.worker?worker&inline';

export function createImageDecoderWorker(): Worker {
  return new AdvancedImageDecoderWorker();
}
