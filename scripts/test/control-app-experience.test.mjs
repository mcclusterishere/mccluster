import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/* Control › System › iPhone app (js/control-room/app-experience.js) against a stub page and a stub Worker.
   The module runs in its own realm, so its arrays are compared by value through JSON. */
const SOURCE = readFileSync(new URL('../../js/control-room/app-experience.js', import.meta.url), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));

function load() {
  const root = { innerHTML: '' };
  const listeners = {};
  const window = {};
  const document = {
    getElementById: (id) => (id === 'crAppExperience' ? root : null),
    addEventListener: (type, fn) => { listeners[type] = fn; }
  };
  vm.runInNewContext(SOURCE, { window, document, Date, String, Object });
  return { mod: window.CR.appExperience, root, listeners };
}
const STATE = { sections: { play: 'native', home: 'native', world: 'web', uprise: 'native' }, web_urls: { play: 'https://mccluster.org/listen.html', home: 'https://mccluster.org/', world: 'https://mccluster.org/world-news.html', uprise: 'https://mccluster.org/equity-uprise.html' }, updated_at: '2026-12-06T10:00:00Z', source: 'owner' };
const radio = (section, value) => ({ matches: (sel) => sel === '[data-appx-section]', getAttribute: () => section, value });

test('it offers the four public sections and never Control', () => {
  const { mod } = load();
  assert.equal(JSON.stringify(mod._sections.map((s) => s[0])), JSON.stringify(['play', 'home', 'world', 'uprise']));
  assert.match(mod.render(), /id="crAppExperience"/);
});

test('it shows each section as the Worker answers it', async () => {
  const { mod, root } = load();
  root.innerHTML = mod.render();
  const calls = [];
  mod.bind(null, { request: async (path, opts) => { calls.push([path, opts]); return STATE; } });
  await tick();
  assert.deepEqual(calls, [['/v1/app/experience', undefined]]);
  assert.match(root.innerHTML, /data-appx-card="world" data-mode="web"/);
  assert.match(root.innerHTML, /data-appx-card="play" data-mode="native"/);
  assert.match(root.innerHTML, /id="crAppx-world-web"[^>]* checked/);
  assert.match(root.innerHTML, /Control in the app always stays native/);
});

test('choosing a mode sends one owner change and shows the saved state', async () => {
  const { mod, root, listeners } = load();
  root.innerHTML = mod.render();
  const calls = [];
  mod.bind(null, { request: async (path, opts) => {
    calls.push([path, opts && opts.method, opts && opts.body]);
    return opts && opts.method === 'PATCH' ? { ...STATE, sections: { ...STATE.sections, play: 'web' } } : STATE;
  } });
  await tick();
  listeners.change({ target: radio('play', 'web') });
  await tick();
  assert.equal(JSON.stringify(calls[1]), JSON.stringify(['/v1/app/experience', 'PATCH', { section: 'play', mode: 'web' }]));
  assert.match(root.innerHTML, /data-appx-card="play" data-mode="web"/);
  assert.match(root.innerHTML, /Play now shows the website in the iPhone app/);
});

test('before the SQL is applied a change says so and leaves the switches where they were', async () => {
  const { mod, root, listeners } = load();
  root.innerHTML = mod.render();
  mod.bind(null, { request: async (path, opts) => {
    if (opts && opts.method === 'PATCH') throw Object.assign(new Error('not applied'), { status: 503, detail: { code: 'APP_EXPERIENCE_NOT_APPLIED' } });
    return { ...STATE, source: 'default', sections: { play: 'native', home: 'native', world: 'native', uprise: 'native' } };
  } });
  await tick();
  assert.match(root.innerHTML, /data-appx-notice="default"/);
  listeners.change({ target: radio('home', 'web') });
  await tick();
  assert.match(root.innerHTML, /data-appx-notice="not-applied"/);
  assert.match(root.innerHTML, /data-appx-card="home" data-mode="native"/);
  assert.doesNotMatch(root.innerHTML, /now shows/);
});

test('a non-owner sees the owner-only notice and no switches', async () => {
  const { mod, root, listeners } = load();
  root.innerHTML = mod.render();
  mod.bind(null, { request: async (path, opts) => {
    if (opts && opts.method === 'PATCH') throw Object.assign(new Error('forbidden'), { status: 403 });
    return STATE;
  } });
  await tick();
  listeners.change({ target: radio('world', 'native') });
  await tick();
  assert.match(root.innerHTML, /Owner only/);
  assert.doesNotMatch(root.innerHTML, /data-appx-section/);
});
