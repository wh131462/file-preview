import assert from 'node:assert/strict';
import test from 'node:test';

import { loadCore } from '../helpers/core.mjs';

const core = await loadCore();

test('extracts and decodes file names from URLs and paths', () => {
  assert.equal(
    core.getFileNameFromUrl('https://example.test/files/report%20final.pdf?token=1'),
    'report final.pdf',
  );
  assert.equal(core.getFileNameFromUrl('/local/path/data.csv'), 'data.csv');
});

test('normalizes URL and link inputs without losing public fields', () => {
  const fromUrl = core.normalizeFile('https://example.test/files/report.pdf', 2);
  assert.match(fromUrl.id, /^url-\d+-2$/);
  assert.equal(fromUrl.name, 'report.pdf');
  assert.equal(fromUrl.type, 'application/pdf');

  const fromLink = core.normalizeFile({
    id: 'known-id',
    name: 'data.tsv',
    url: '/data.tsv',
    type: '',
    size: 42,
  });
  assert.deepEqual(fromLink, {
    id: 'known-id',
    name: 'data.tsv',
    url: '/data.tsv',
    type: 'text/tab-separated-values',
    size: 42,
  });
});

test('normalizes File input and preserves the original object', () => {
  const input = new File(['hello'], 'note.txt', { type: '' });
  const normalized = core.normalizeFile(input, 1);

  try {
    assert.match(normalized.id, /^file-\d+-1$/);
    assert.equal(normalized.name, 'note.txt');
    assert.equal(normalized.type, 'text/plain');
    assert.equal(normalized.size, 5);
    assert.equal(normalized.file, input);
    assert.match(normalized.url, /^blob:/);
  } finally {
    URL.revokeObjectURL(normalized.url);
  }
});

test('normalizes local TypeScript files as source even when the browser reports video/mp2t', () => {
  const input = new File(['const answer: number = 42;'], 'source.ts', { type: 'video/mp2t' });
  const normalized = core.normalizeFile(input);

  try {
    assert.equal(normalized.type, 'text/typescript');
    assert.equal(core.getFileType(normalized), 'text');
  } finally {
    URL.revokeObjectURL(normalized.url);
  }
});

test('normalizes wrapped local TypeScript files as source', () => {
  const input = new File(['const answer: number = 42;'], 'source.ts', { type: 'video/mp2t' });
  const normalized = core.normalizeFile({
    id: 'wrapped-source',
    name: input.name,
    url: 'blob:source',
    type: input.type,
    size: input.size,
    file: input,
  });

  assert.equal(normalized.type, 'text/typescript');
  assert.equal(normalized.file, input);
  assert.equal(core.getFileType(normalized), 'text');
});

test('resolves close-button defaults by preview mode', () => {
  assert.equal(core.resolveShowClose('modal'), true);
  assert.equal(core.resolveShowClose('embed'), false);
  assert.equal(core.resolveShowClose(undefined), false);
  assert.equal(core.resolveShowClose('modal', false), false);
  assert.equal(core.resolveShowClose('embed', true), true);
});

test('maps MIME types and detects advanced image categories', () => {
  assert.equal(core.getMimeTypeFromExtension('HEIC'), 'image/heic');
  assert.equal(core.getMimeTypeFromFileName('scan.TIFF'), 'image/tiff');
  assert.equal(core.getMimeTypeFromFileName('unknown.bin'), 'application/octet-stream');
  assert.equal(core.isAdvancedImageFormat('image/avif'), true);
  assert.equal(core.isAdvancedImageFormat('image/png'), false);
  assert.equal(core.isRawFormat('image/x-nikon-nef'), true);
  assert.equal(core.isRawFormat('image/heic'), false);
});

test('detects advanced images by explicit type, extension and magic number', async () => {
  assert.equal(
    await core.detectImageFormat(new File(['content'], 'unknown.bin', { type: 'image/avif' })),
    'image/avif',
  );
  assert.equal(await core.detectImageFormat(new File(['content'], 'scan.tiff')), 'image/tiff');

  const psdHeader = new Uint8Array([0x38, 0x42, 0x50, 0x53, 0, 0, 0, 0]);
  assert.equal(await core.detectImageFormat(new File([psdHeader], 'unknown.bin')), 'image/vnd.adobe.photoshop');
});

test('registers and retrieves custom image loaders', () => {
  const loader = { decode: async (blob) => blob };
  core.registerLoader('image/x-test', loader);

  assert.equal(core.hasLoader('image/x-test'), true);
  assert.equal(core.getLoader('image/x-test'), loader);
  assert.equal(core.getLoader('image/x-missing'), null);
});

test('uses English fallback while respecting explicit fallback locales and custom messages', () => {
  const t = core.createTranslator({ locale: 'fr-FR', messages: { 'fr-FR': { 'common.close': 'Fermer' } } });
  assert.equal(t('common.close'), 'Fermer');
  assert.equal(t('zip.file_tree'), 'File tree');
  assert.equal(core.createTranslator({ locale: 'fr-FR', fallbackLocale: 'zh-CN' })('zip.file_tree'), '文件树');
  assert.equal(core.createTranslator({ locale: 'fr-FR', fallbackLocale: 'unknown' })('common.close'), 'Close');
  assert.equal(t('missing.key'), 'missing.key');
  for (const key of Object.keys(core.builtInMessages['zh-CN'])) {
    assert.ok(key in core.builtInMessages['en-US'], `Missing English translation: ${key}`);
    assert.doesNotMatch(core.builtInMessages['en-US'][key], /\p{Script=Han}/u);
  }
  assert.deepEqual(Object.keys(core.builtInMessages['en-US']).sort(), Object.keys(core.builtInMessages['zh-CN']).sort());
});

test('translates nested decoder errors and Worker payloads without losing parameters', () => {
  const detail = new core.PreviewError('image.canvas_export_failed', { format: 'TIFF', output: 'PNG' });
  const error = new core.PreviewError('image.tiff_decode_failed', undefined, detail);
  const en = core.createTranslator({ locale: 'en-US' });
  const zh = core.createTranslator({ locale: 'zh-CN' });
  assert.equal(error.message, 'TIFF decode failed: Failed to convert TIFF Canvas to PNG');
  assert.equal(core.translateError(zh, error), 'TIFF 解码失败: TIFF Canvas 转换为 PNG 失败');
  const payload = JSON.parse(JSON.stringify({ key: error.key, params: error.params, detail: error.detail }));
  assert.equal(core.translateError(zh, payload), core.translateError(zh, error));
  assert.equal(core.translateError(en, payload), error.message);
  const customized = core.createTranslator({ locale: 'en-US', messages: { 'en-US': { 'image.tiff_decode_failed': 'Cannot decode TIFF: {error}' } } });
  assert.equal(core.translateError(customized, error), 'Cannot decode TIFF: Failed to convert TIFF Canvas to PNG');
  assert.equal(core.translateError(en, new Error('Original decoder detail')), 'Original decoder detail');
  assert.equal(core.translateError(en, new core.PreviewError('image.heic_decode_failed', undefined, { message: 'Corrupt file' })), 'HEIC decode failed, file may be corrupted: Corrupt file');
});

test('localizes HTTP errors from both Blob and text requests', async () => {
  const zh = core.createTranslator({ locale: 'zh-CN' });
  for (const run of [
    () => core.fetchAsBlobUrl('/forbidden', async () => new Response('', { status: 403 })),
    () => core.fetchTextUtf8('/forbidden', { fetcher: async () => new Response('', { status: 403 }) }),
  ]) {
    await assert.rejects(run, (error) => {
      assert.equal(error.message, 'Request failed: 403');
      assert.equal(core.translateError(zh, error), '请求失败: 403');
      return true;
    });
  }
});

test('createPreviewEventsChannel deduplicates, checks generations, unwraps errors and records duration', () => {
  const errors = [];
  const rendered = [];
  let ctx = {
    file: { id: 'f0', name: 'a.pdf', url: 'https://example.test/a.pdf', type: 'application/pdf' },
    index: 0,
    urls: ['https://example.test/a.pdf', 'blob:a'],
  };

  const channel = core.createPreviewEventsChannel({
    getContext: () => ctx,
    onError: (payload) => errors.push(payload),
    onRendered: (payload) => rendered.push(payload),
  });

  // begin -> ready 记录耗时与文件类型，同一次加载去重
  channel.reporter.begin('blob:a');
  channel.reporter.ready();
  channel.reporter.ready();
  assert.equal(rendered.length, 1);
  assert.equal(rendered[0].fileType, 'pdf');
  assert.equal(typeof rendered[0].durationMs, 'number');

  // PreviewRequestError 解包原始异常，且同一加载仅派发一次
  const rawErr = new Error('boom');
  channel.reporter.error(new core.PreviewRequestError(rawErr));
  channel.reporter.error(new Error('second'));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error, rawErr);
  assert.equal(errors[0].stage, 'request');

  // reportRequestError 仅接收匹配当前文件原始 URL 的请求失败
  channel.reportRequestError('https://example.test/other.pdf', new Error('stale-url'));
  assert.equal(errors.length, 1);

  // 切换文件 + reset 后允许新文件再次上报，旧代次迟到回调被丢弃
  channel.reporter.begin('https://example.test/a.pdf');
  ctx = {
    file: { id: 'f1', name: 'b.png', url: 'https://example.test/b.png', type: 'image/png' },
    index: 1,
    urls: ['https://example.test/b.png'],
  };
  channel.reset();
  // begun 仍停留在 index 0：迟到的 error/ready 必须忽略
  channel.reporter.error(new Error('late-error'));
  channel.reporter.ready();
  assert.equal(errors.length, 1);
  assert.equal(rendered.length, 1);

  channel.reportRequestError('https://example.test/b.png', new Error('b-failed'));
  assert.equal(errors.length, 2);
  assert.equal(errors[1].index, 1);
  assert.equal(errors[1].stage, 'request');
});

test('navigation helpers handle bounds, loop mode and modal/embed keyboard actions', () => {
  assert.equal(core.getPreviousIndex(0, 3, false), null);
  assert.equal(core.getPreviousIndex(0, 3, true), 2);
  assert.equal(core.getPreviousIndex(2, 3, false), 1);
  assert.equal(core.getPreviousIndex(0, 1, true), null);

  assert.equal(core.getNextIndex(2, 3, false), null);
  assert.equal(core.getNextIndex(2, 3, true), 0);
  assert.equal(core.getNextIndex(1, 3, false), 2);
  assert.equal(core.getNextIndex(0, 1, true), null);

  assert.deepEqual(
    core.resolveKeyboardNavAction('Escape', { mode: 'modal', currentIndex: 0, totalFiles: 2 }),
    { type: 'close' },
  );
  assert.equal(
    core.resolveKeyboardNavAction('Escape', { mode: 'embed', currentIndex: 0, totalFiles: 2 }),
    null,
  );
  assert.deepEqual(
    core.resolveKeyboardNavAction('Home', { mode: 'embed', currentIndex: 2, totalFiles: 4 }),
    { type: 'navigate', index: 0 },
  );
  assert.equal(
    core.resolveKeyboardNavAction('Home', { mode: 'embed', currentIndex: 0, totalFiles: 4 }),
    null,
  );
  assert.deepEqual(
    core.resolveKeyboardNavAction('End', { mode: 'modal', currentIndex: 1, totalFiles: 4 }),
    { type: 'navigate', index: 3 },
  );
});

test('imageViewportController manages zoom, rotation, fit, clamp, drag and pinch origin', () => {
  const ctrl = core.createImageViewportController({ resetRotationOnFit: true });
  const container = {
    clientWidth: 400,
    clientHeight: 300,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
  };

  ctrl.setNaturalSize(800, 600, container);
  assert.equal(ctrl.getState().zoom, 0.5);
  assert.deepEqual(ctrl.getState().position, { x: 0, y: 0 });

  ctrl.rotateRight();
  assert.equal(ctrl.getState().rotation, 90);
  ctrl.rotateLeft();
  ctrl.rotateLeft();
  assert.equal(ctrl.getState().rotation, 270);

  ctrl.fitToContainer(container);
  assert.equal(ctrl.getState().rotation, 0);

  for (let i = 0; i < 120; i++) ctrl.zoomIn();
  assert.equal(ctrl.getState().zoom, core.IMAGE_MAX_ZOOM);
  for (let i = 0; i < 200; i++) ctrl.zoomOut();
  assert.equal(ctrl.getState().zoom, core.IMAGE_MIN_ZOOM);

  ctrl.originalSize();
  assert.equal(ctrl.getState().zoom, 1);

  // 鼠标左键拖拽与边界限制
  ctrl.handleMouseDown({ button: 0, clientX: 100, clientY: 100 });
  assert.equal(ctrl.getState().isDragging, true);
  ctrl.handleMouseMove({ clientX: 5000, clientY: 5000 }, container);
  const clamped = ctrl.getState().position;
  assert.ok(clamped.x > 0 && clamped.x < 5000);
  assert.ok(clamped.y > 0 && clamped.y < 5000);
  ctrl.handleMouseUp();
  assert.equal(ctrl.getState().isDragging, false);

  // 双指缩放原点：在容器中心右侧 (300, 150) 捏合放大 2 倍，初始位置在 (0, 0)
  ctrl.originalSize();
  ctrl.handleTouchStart({
    touches: [
      { clientX: 250, clientY: 150 },
      { clientX: 350, clientY: 150 },
    ],
  });
  ctrl.handleTouchMove(
    {
      touches: [
        { clientX: 200, clientY: 150 },
        { clientX: 400, clientY: 150 },
      ],
    },
    container,
  );
  assert.equal(ctrl.getState().zoom, 2);
  // centerX = 300 - 200 = 100; pos.x = 100 - 2 * (100 - 0) = -100
  assert.deepEqual(ctrl.getState().position, { x: -100, y: 0 });
  ctrl.handleTouchEnd();
});

test('pdf outline helpers escape HTML entities and find active outline item', () => {
  assert.equal(
    core.escapeHtmlText('<script>"alert" & \'xss\'</script>'),
    '&lt;script&gt;&quot;alert&quot; &amp; &#39;xss&#39;&lt;/script&gt;',
  );

  const html = core.renderPdfOutlineHtml(
    [{ title: '1. <Intro> & "Overview"', dest: ['ref', { name: 'XYZ' }] }],
    '1. <Intro> & "Overview"-0-0',
    'vfp',
  );
  assert.doesNotMatch(html, /<Intro>/);
  assert.match(html, /vfp-bg-surface-2/);
  assert.match(html, /data-outline-dest="\[&quot;ref&quot;,\{&quot;name&quot;:&quot;XYZ&quot;\}\]"/);

  const map = new Map([
    ['ch1-0-0', 1],
    ['ch2-1-0', 5],
    ['ch3-2-0', 10],
  ]);
  assert.equal(core.findActiveOutlineKey(map, 4), 'ch1-0-0');
  assert.equal(core.findActiveOutlineKey(map, 5), 'ch2-1-0');
  assert.equal(core.findActiveOutlineKey(map, 12), 'ch3-2-0');
});
