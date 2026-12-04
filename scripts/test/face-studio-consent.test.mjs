import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as curves from '../../js/face-studio/curves.mjs';

const deferred = () => {
  let resolve;
  const promise = new Promise((yes) => { resolve = yes; });
  return { promise, resolve };
};
const turn = () => new Promise((resolve) => setImmediate(resolve));
const fixture = (kind) => ({ kind, blob: new Blob(['synthetic-video']), mime: 'video/webm', durationMs: 4000, curves: null });

/* Run the real application callbacks with controlled storage completions. Imports and the DOM boot call are
   replaced only to isolate asynchronous consent behavior; no copy of finish/withdraw/restore lives in this test.
   Browser camera, actual IndexedDB and tracking quality are separate integration checks. */
function application(store) {
  class Element {
    constructor() {
      this.value = 'neutral'; this.checked = false; this.textContent = ''; this.dataset = {};
      this.style = { setProperty() {} }; this.classList = { toggle() {} };
      this.options = ['neutral', 'range', 'call'].map((value) => ({ value }));
    }
    querySelector() { return new Element(); }
    addEventListener() {} append() {} remove() {} removeAttribute() {} load() {}
  }
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const source = readFileSync(new URL('../../js/face-studio/app.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes('\nwire();\n'), 'the application boot boundary is present');
  const callbacks = source.replace(/^import[\s\S]*?;\n/gm, '').split('\nwire();\n')[0];
  const context = {
    ...curves, store, MODEL_INFO: { name: 'scripted-test' }, createTracker: async () => null,
    Blob, Date, performance: { now: () => 10000 }, setTimeout, clearTimeout,
    URL: { createObjectURL: () => 'blob:synthetic', revokeObjectURL() {} },
    document: { getElementById: element, querySelector: () => new Element(), createElement: () => new Element() },
    window: {}, console
  };
  vm.runInNewContext(callbacks + '\nglobalThis.callbacks = { finish, withdraw, restore, state };', context);
  return { ...context.callbacks, status: () => element('fsStatus').textContent };
}

test('withdrawal wins over a neutral retake whose dependent-take deletion finishes late', async () => {
  let stored = { neutral: fixture('neutral'), range: fixture('range') };
  const entered = deferred(), release = deferred();
  const app = application({
    deleteTake: async (kind) => { delete stored[kind]; entered.resolve(); await release.promise; },
    saveTake: async (take) => { stored[take.kind] = take; },
    clearAll: async () => { stored = {}; }
  });
  app.state.takes = { ...stored };
  const current = { kind: 'neutral', start: 6000, chunks: [new Blob(['retake'])], samples: [] };
  app.state.current = current;
  const finishing = app.finish(current, { mimeType: 'video/webm' });
  await entered.promise;
  await app.withdraw();
  assert.equal(Object.keys(stored).length, 0);
  release.resolve(); await finishing;
  assert.equal(Object.keys(stored).length, 0, 'late completion cannot write the withdrawn neutral');
  assert.equal(Object.keys(app.state.takes).length, 0);
  assert.match(app.status(), /Camera stopped/);
});

test('withdrawal wins over a saved-session read that completes late', async () => {
  const entered = deferred(), release = deferred();
  const app = application({
    available: async () => true,
    loadTakes: async () => { entered.resolve(); await release.promise; return { neutral: fixture('neutral') }; },
    clearAll: async () => {}
  });
  const restoring = app.restore();
  await entered.promise;
  await app.withdraw();
  release.resolve(); await restoring;
  assert.equal(Object.keys(app.state.takes).length, 0, 'withdrawn footage must not reappear in the page');
  assert.match(app.status(), /Camera stopped/);
});

test('failed browser deletion is reported without claiming that saved takes were cleared', async () => {
  const app = application({ clearAll: async () => { throw new Error('storage unavailable'); } });
  app.state.takes = { neutral: fixture('neutral') };
  await app.withdraw();
  assert.equal(Object.keys(app.state.takes).length, 0);
  assert.match(app.status(), /could not clear its saved takes/);
  assert.doesNotMatch(app.status(), /in this browser are cleared/);
});

test('withdrawal storage clear is ordered after an already-started save', async () => {
  const operations = [], transactions = [];
  const original = globalThis.indexedDB;
  globalThis.indexedDB = {
    open() {
      const request = {};
      request.result = {
        close() {},
        transaction() {
          const tx = { objectStore: () => ({
            put: () => operations.push('save'),
            clear: () => operations.push('clear')
          }) };
          transactions.push(tx);
          return tx;
        }
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    }
  };
  try {
    const store = await import('../../js/face-studio/store.mjs?withdrawal-order');
    const saving = store.saveTake(fixture('neutral'));
    const clearing = store.clearAll();
    await turn();
    assert.deepEqual(operations, ['save'], 'clear waits for the pending save transaction');
    transactions[0].oncomplete(); await saving; await turn();
    assert.deepEqual(operations, ['save', 'clear']);
    transactions[1].oncomplete(); await clearing;
  } finally {
    if (original === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = original;
  }
});

