import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

/**
 * 为指定前缀的框架包生成统一的 PostCSS 配置：
 * 1. fp-shared-styles：展开 `@fp-include` 引入的共享样式，把独立 `fp-` 前缀改写为 `${prefix}-`（不影响 `--fp-*` 变量与 `.rfp-video-player`）
 * 2. tailwindcss / autoprefixer
 * 3. postcss-prefix-selector：把未作用域化的选择器限制在 `.${prefix}-root` 下
 */
export function createPostcssConfig({ prefix, fromDir }) {
  const req = createRequire(join(fromDir, 'package.json'));
  const postcss = req('postcss');
  const tailwindcss = req('tailwindcss');
  const autoprefixer = req('autoprefixer');
  const prefixSelector = req('postcss-prefix-selector');
  const rootSelector = `.${prefix}-root`;

  const fpSharedStylesPlugin = {
    postcssPlugin: 'fp-shared-styles',
    Once(root, { result }) {
      const entryFile = root.source?.input.file || join(fromDir, 'src/index.css');
      root.walkAtRules('fp-include', (atRule) => {
        const rawParam = atRule.params.trim().replace(/^(['"])(.*)\1$/, '$2');
        const resolvedPath = resolve(dirname(entryFile), rawParam);
        const css = readFileSync(resolvedPath, 'utf8');
        const rewritten = css.replace(/(?<![-\w])fp-/g, `${prefix}-`);
        const parsed = postcss.parse(rewritten, { from: resolvedPath });
        atRule.replaceWith(parsed.nodes);
        result.messages.push({
          type: 'dependency',
          plugin: 'fp-shared-styles',
          file: resolvedPath,
          parent: entryFile,
        });
      });
    },
  };

  return {
    plugins: [
      fpSharedStylesPlugin,
      tailwindcss({ config: join(fromDir, 'tailwind.config.js') }),
      autoprefixer(),
      prefixSelector({
        prefix: rootSelector,
        transform(_prefix, selector, prefixedSelector) {
          if (selector.includes(rootSelector)) return selector;
          if (selector === ':root') return rootSelector;
          if (selector === 'body') return rootSelector;
          // 保留 video.js 全屏模式的 body 选择器（全屏功能需要）
          if (selector.startsWith('body.vjs-') || selector.startsWith('.vjs-full-window')) return selector;
          if (selector.startsWith('body ')) return `${rootSelector} ${selector.slice(5)}`;
          if (selector.startsWith('body.')) return `${rootSelector}${selector.slice(4)}`;
          return prefixedSelector;
        },
      }),
    ],
  };
}
