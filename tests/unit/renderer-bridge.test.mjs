import assert from 'node:assert/strict';
import test from 'node:test';

import { loadCore } from '../helpers/core.mjs';

const core = await loadCore();

const previewFile = {
  id: 'file-1',
  name: 'book.xlsx',
  url: 'blob:book',
  type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function createHub(context = { file: previewFile, index: 0 }) {
  const hub = core.createRendererEventHub({ dev: false });
  hub.configure(context);
  return hub;
}

function createBridge(hub, overrides = {}) {
  const calls = { attach: [], cleanup: 0, destroy: 0 };
  const spec = {
    id: 'xlsx',
    getState: () => ({ sheetName: 'Sheet1', sheetIndex: 0, sheets: ['Sheet1', 'Sheet2'] }),
    attach: (ctx) => {
      calls.attach.push(ctx.generation);
      ctx.emit('xlsx:sheet-change', { sheetName: 'Sheet1' }, 'init');
      return () => {
        calls.cleanup += 1;
      };
    },
    destroyNative: () => {
      calls.destroy += 1;
    },
    ...overrides,
  };
  const bridge = core.createRendererBridge(spec, {
    sink: hub,
    getFile: () => previewFile,
    allocateGeneration: () => hub.allocateGeneration(),
  });
  hub.connect(bridge);
  return { bridge, calls };
}

test('event envelope is enriched by the hub', () => {
  const hub = createHub();
  const events = [];
  hub.onAny((event) => events.push(event));
  const { bridge } = createBridge(hub);

  bridge.setNative({ id: 'native-1' }, null);

  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.renderer, 'xlsx');
  assert.equal(event.type, 'xlsx:sheet-change');
  assert.equal(event.source, 'init');
  assert.equal(event.generation, 1);
  assert.equal(event.file, previewFile);
  assert.equal(event.index, 0);
  assert.deepEqual(event.payload, { sheetName: 'Sheet1' });
});

test('native instance is generation scoped and replaces cleanly', () => {
  const hub = createHub();
  const { bridge, calls } = createBridge(hub);
  const first = { id: 'native-1' };
  const second = { id: 'native-2' };

  bridge.setNative(first, null);
  assert.equal(bridge.getNativeInstance(), first);
  const changes = [];
  hub.onNativeInstanceChange((change) => changes.push(change));

  bridge.setNative(second, null);

  assert.equal(calls.cleanup, 1, 'previous attach cleanup runs');
  assert.equal(calls.destroy, 1, 'previous native instance is destroyed');
  assert.equal(bridge.getNativeInstance(), second);
  assert.equal(bridge.getGeneration(), 2);
  assert.deepEqual(changes, [{ renderer: 'xlsx', generation: 2 }]);
});

test('explicit releaseNative before remount does not destroy the new native', () => {
  const hub = createHub();
  const { bridge, calls } = createBridge(hub);

  bridge.setNative({ id: 'a' }, null);
  assert.equal(calls.destroy, 0);

  // 渲染器重建时的正确顺序：先释放旧控件，再创建并交给 setNative
  bridge.releaseNative();
  assert.equal(calls.destroy, 1);

  bridge.setNative({ id: 'b' }, null);
  assert.equal(calls.destroy, 1, 'setNative must not destroy again after release');
  assert.equal(bridge.getNativeInstance().id, 'b');
});

test('stale bridge events are dropped by generation and identity checks', () => {
  const hub = createHub();
  const events = [];
  hub.onAny((event) => events.push(event));

  const first = createBridge(hub);
  first.bridge.setNative({ id: 'a' }, null);
  const firstBridge = first.bridge;

  const second = createBridge(hub);
  second.bridge.setNative({ id: 'b' }, null);

  const before = events.length;
  firstBridge.emit('xlsx:sheet-change', { sheetName: 'Sheet1' }, 'user');
  assert.equal(events.length, before, 'stale bridge must not publish');
  assert.equal(hub.getNativeInstance(), second.bridge.getNativeInstance());
});

test('replay delivers the latest cached event to late subscribers', () => {
  const hub = createHub();
  const { bridge } = createBridge(hub);
  bridge.setNative({ id: 'native-1' }, null);

  const replayed = [];
  hub.on('xlsx:sheet-change', (event) => replayed.push(event), { replay: true });

  assert.equal(replayed.length, 1);
  assert.equal(replayed[0].generation, 1);
});

test('file switch clears the replay cache', () => {
  const hub = createHub();
  const { bridge } = createBridge(hub);
  bridge.setNative({ id: 'native-1' }, null);

  hub.configure({
    file: { ...previewFile, id: 'file-2', url: 'blob:book-2' },
    index: 1,
  });

  const replayed = [];
  hub.on('xlsx:sheet-change', (event) => replayed.push(event), { replay: true });
  assert.equal(replayed.length, 0);
});

test('duplicate subscriptions are collapsed and unsubscribe is idempotent', () => {
  const hub = createHub();
  const { bridge } = createBridge(hub);
  const received = [];
  const callback = (event) => received.push(event);

  const offFirst = hub.on('xlsx:sheet-change', callback);
  const offSecond = hub.on('xlsx:sheet-change', callback);
  bridge.setNative({ id: 'native-1' }, null);
  assert.equal(received.length, 1);

  offFirst();
  offFirst();
  offSecond();
  bridge.emit('xlsx:sheet-change', { sheetName: 'Sheet2' }, 'user');
  assert.equal(received.length, 1);
});

test('on and onAny are independent subscriptions', () => {
  const hub = createHub();
  const { bridge } = createBridge(hub);
  let typed = 0;
  let any = 0;

  hub.on('xlsx:sheet-change', () => {
    typed += 1;
  });
  hub.onAny(() => {
    any += 1;
  });
  bridge.setNative({ id: 'native-1' }, null);

  assert.equal(typed, 1);
  assert.equal(any, 1);
});

test('subscriber errors are isolated', () => {
  const hub = createHub();
  const { bridge } = createBridge(hub);
  const received = [];
  const originalError = console.error;
  console.error = () => {};
  try {
    hub.onAny(() => {
      throw new Error('boom');
    });
    hub.onAny((event) => received.push(event));
    bridge.setNative({ id: 'native-1' }, null);
  } finally {
    console.error = originalError;
  }

  assert.equal(received.length, 1);
});

test('disposed bridge no longer publishes and hub state is released', () => {
  const hub = createHub();
  const { bridge, calls } = createBridge(hub);
  bridge.setNative({ id: 'native-1' }, null);

  bridge.dispose();
  assert.equal(calls.cleanup, 1);
  assert.equal(calls.destroy, 1);

  const events = [];
  hub.onAny((event) => events.push(event));
  bridge.emit('xlsx:sheet-change', { sheetName: 'Sheet2' }, 'user');
  assert.equal(events.length, 0);
  assert.equal(hub.getState(), null);
  assert.equal(hub.getNativeInstance(), null);
});

test('disposed hub ignores later connections and reads', () => {
  const hub = createHub();
  hub.dispose();

  const { bridge } = createBridge(hub);
  bridge.setNative({ id: 'after-dispose' }, null);

  assert.equal(hub.getBridge(), null);
  assert.equal(hub.getState(), null);
  assert.equal(hub.getNativeInstance(), null);
});

test('hasSubscribers reflects real subscriptions', () => {
  const hub = createHub();
  const { bridge } = createBridge(hub);

  assert.equal(hub.hasSubscribers('xlsx'), false);
  const off = hub.on('xlsx:sheet-change', () => {});
  assert.equal(hub.hasSubscribers('xlsx'), true);
  assert.equal(hub.hasSubscribers('xlsx', 'xlsx:sheet-change'), true);
  assert.equal(hub.hasSubscribers('xlsx', 'xlsx:selection-change'), false);
  off();
  assert.equal(hub.hasSubscribers('xlsx'), false);
});

test('attach failures do not break the channel', () => {
  const hub = createHub();
  const originalError = console.error;
  console.error = () => {};
  try {
    const { bridge } = createBridge(hub, {
      attach: () => {
        throw new Error('attach boom');
      },
    });
    const events = [];
    hub.onAny((event) => events.push(event));
    bridge.setNative({ id: 'native-1' }, null);
    bridge.emit('xlsx:sheet-change', { sheetName: 'Sheet2' }, 'user');
    assert.equal(events.length, 1);
  } finally {
    console.error = originalError;
  }
});

test('host attach hook runs per generation and is cleaned up', () => {
  const hub = createHub();
  let hostAttachCalls = 0;
  let hostCleanupCalls = 0;
  const spec = {
    id: 'xlsx',
    getState: () => ({}),
    attach: () => {},
  };
  const bridge = core.createRendererBridge(spec, {
    sink: hub,
    getFile: () => previewFile,
    allocateGeneration: () => hub.allocateGeneration(),
    getHostAttach: () => () => {
      hostAttachCalls += 1;
      return () => {
        hostCleanupCalls += 1;
      };
    },
  });

  bridge.setNative({ id: 'a' }, null);
  bridge.setNative({ id: 'b' }, null);
  bridge.dispose();

  assert.equal(hostAttachCalls, 2);
  assert.equal(hostCleanupCalls, 2);
});

test('throttled subscribers receive trailing events', async () => {
  const hub = createHub();
  const { bridge } = createBridge(hub);
  bridge.setNative({ id: 'native-1' }, null);

  const received = [];
  hub.on('xlsx:sheet-change', (event) => received.push(event.payload), { throttle: 40 });
  bridge.emit('xlsx:sheet-change', { sheetName: 'A' }, 'user');
  bridge.emit('xlsx:sheet-change', { sheetName: 'B' }, 'user');

  assert.deepEqual(received, [{ sheetName: 'A' }]);
  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.deepEqual(received, [{ sheetName: 'A' }, { sheetName: 'B' }]);
});

test('forward publishes externally built events such as zip nesting', () => {
  const hub = createHub();
  const events = [];
  hub.onAny((event) => events.push(event));

  hub.forward({
    renderer: 'xlsx',
    type: 'xlsx:sheet-change',
    source: 'init',
    generation: 3,
    file: { ...previewFile, id: 'nested', name: 'nested.xlsx' },
    index: 0,
    path: ['folder', 'nested.xlsx'],
    payload: { sheetName: 'Sheet1' },
  });

  assert.equal(events.length, 1);
  assert.deepEqual(events[0].path, ['folder', 'nested.xlsx']);
});
