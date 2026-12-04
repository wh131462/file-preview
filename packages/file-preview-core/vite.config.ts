import { defineConfig, type Plugin } from 'vite';
import { resolve, join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { existsSync, readdirSync, rmSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const OUT_DIR = resolve(__dirname, 'lib');

/**
 * emptyOutDir: false 会让历史 hash chunk 在 lib/ 堆积。
 * 构建结束后只删除 lib/ 根目录中「本次未产出」的 JS 文件：
 * 不动当前产物（不会与 ng-packagr watch 竞争），也不动 tsc 生成的 .d.ts。
 */
function pruneStaleChunks(): Plugin {
  const emitted = new Set<string>();
  return {
    name: 'fp-core-prune-stale-chunks',
    apply: 'build',
    buildStart() {
      emitted.clear();
    },
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) emitted.add(fileName);
    },
    closeBundle() {
      if (!existsSync(OUT_DIR) || emitted.size === 0) return;
      for (const name of readdirSync(OUT_DIR)) {
        if (!/\.(js|mjs|cjs)$/.test(name) || emitted.has(name)) continue;
        rmSync(join(OUT_DIR, name), { force: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [pruneStaleChunks()],
  // Worker 独立 bundle（与主 bundle 分开 rollup）。
  // 主 bundle external 了 jpeg2000 / @cornerstonejs/codec-openjpeg；
  // Worker bundle 默认不继承 build.rollupOptions.external，所以这两个包会被打进 worker，
  // 与 `?worker&inline` 配合后，worker 作为 base64 自包含字符串嵌入 jp2Loader chunk。
  worker: {
    format: 'es',
    rollupOptions: {
      // 关键：禁止 worker bundle 拆 chunk，让 jpeg2000 / openjpeg 与 worker 主体一起
      // inline 进 base64 字符串。否则 Blob URL worker 无法解析相对路径的 chunk。
      output: {
        inlineDynamicImports: true,
      },
      onwarn(warning, defaultHandler) {
        // emscripten 输出含 Node `fs` / `path` 引用，在浏览器路径下不执行；过滤这类无害警告
        if (
          warning.code === 'UNRESOLVED_IMPORT' &&
          (warning.exporter === 'fs' || warning.exporter === 'path')
        ) {
          return;
        }
        if (
          typeof warning.message === 'string' &&
          warning.message.includes('has been externalized for browser compatibility')
        ) {
          return;
        }
        defaultHandler(warning);
      },
    },
  },
  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      name: 'FilePreviewCore',
      formats: ['es', 'cjs'],
      fileName: (format) => `index.${format === 'es' ? 'mjs' : 'cjs'}`,
    },
    rollupOptions: {
      external: [
        'exceljs',
        'jszip',
        // 图片解码库（动态 import，运行时由使用方包提供）
        'heic2any',
        '@jsquash/avif',
        'utif',
        'ag-psd',
        'jpeg2000',
        '@cornerstonejs/codec-openjpeg',
      ],
      onwarn(warning, defaultHandler) {
        // openjpeg WASM 胶水代码包含 Node 的 fs / path import，浏览器路径下不执行，可忽略
        if (
          warning.code === 'UNRESOLVED_IMPORT' &&
          (warning.exporter === 'fs' || warning.exporter === 'path')
        ) {
          return;
        }
        if (
          typeof warning.message === 'string' &&
          warning.message.includes('has been externalized for browser compatibility')
        ) {
          return;
        }
        defaultHandler(warning);
      },
    },
    sourcemap: false,
    // Keep lib/*.d.ts (emitted by tsc). Wiping lib races ng-packagr watch.
    emptyOutDir: false,
    outDir: OUT_DIR,
  },
});
