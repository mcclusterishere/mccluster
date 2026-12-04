/* Boot the two actual browser scripts and company router. Only Worker replies,
   localStorage, time and DOM/WebView events are disposable test fixtures. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { companySiteResponse } from '../../workers/mccluster/src/company-site/router.js';

const origin = 'https://mccluster.org', view = origin + '/auth/owner-local.html';
const statusUrl = 'https://api.mccluster.org/v1/status', workspaceUrl = 'https://api.mccluster.org/v1/workspaces/me';
const source = path => readFileSync(new URL('../..' + path, import.meta.url), 'utf8');
const documentHtml = source('/auth/owner-local.html');
const scripts = [...documentHtml.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g)].map(m => m[1]);
const plain = value => JSON.parse(JSON.stringify(value));

function fixture(t, options = {}) {
  const f = { owner: randomUUID(), login: randomUUID(), house: randomUUID(), now: Date.now(), enabled: true, role: 'owner',
    seen: [], assets: [], timers: new Set(), storage: new Map(), events: new Map(), nodes: new Map() };
  const localStorage = {
    getItem: key => f.storage.get(key) ?? null,
    setItem: (key, value) => f.storage.set(key, String(value)),
    removeItem: key => f.storage.delete(key)
  };
  f.signIn = (sub = f.owner, session_id = f.login, exp = Math.floor(f.now / 1000) + 3600) => {
    const access_token = 'h.' + Buffer.from(JSON.stringify({ sub, session_id, exp })).toString('base64url') + '.s';
    f.storage.set('mccdb_session', JSON.stringify({ access_token, expires_at: exp }));
  };
  if (!options.signedOut) f.signIn();
  const document = {
    documentElement: { classList: { add() {}, toggle() {}, remove() {}, contains() { return false; } }, hasAttribute: () => false },
    createElement: tag => { assert.ok(tag === 'script' || tag === 'style'); return {}; },
    getElementById: id => {
      assert.ok(documentHtml.includes('id="' + id + '"'));
      if (!f.nodes.has(id)) f.nodes.set(id, {});
      return f.nodes.get(id);
    },
    head: { appendChild: el => { if (el && el.src) { run(el.src); el.onload(); } } }
  };
  const context = vm.createContext({
    localStorage, document, crypto: { randomUUID }, atob, URL, location: new URL(options.url || view),
    navigator: {}, AbortController, Date: class extends Date { static now() { return f.now; } },
    setTimeout: (cb, ms) => { const timer = setTimeout(cb, ms); f.timers.add(timer); return timer; }, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener: (type, cb) => { f.events.set(type, cb); },
    dispatchEvent: event => { f.events.get(event.type)?.(event); },
    CustomEvent: class { constructor(type) { this.type = type; } },
    fetch: async (url, init) => {
      f.seen.push({ url, init });
      assert.ok([statusUrl, workspaceUrl].includes(url), 'only the existing Worker owner checks may run');
      if (f.hold) await f.hold;
      if (f.offline) throw new Error('fixture disconnected');
      if (f.http) return { ok: false, status: f.http };
      const body = url === statusUrl ? { ok: true, operator: { id: f.operator || f.owner, email: 'private@invalid.test' } } :
        { ok: true, profile: { id: f.profile || f.owner }, default_org_id: f.house, workspaces:
          [{ slug: 'mccluster', kind: 'studio', org_id: f.house, enabled: f.enabled, role: f.role }] };
      return { ok: true, json: async () => body };
    }
  });
  function run(asset) {
    const path = new URL(asset, view).pathname;
    f.assets.push(path);
    vm.runInContext(source(path), context, { filename: path });
  }
  context.window = context;
  context.top = options.framed ? {} : context;
  context.parent = options.framed ? {} : context;
  for (const s of scripts) run(s);
  f.win = context; f.api = context.McClusterOwnerChatV1;
  f.call = async (op = 'verify_owner_local', input = {}) => {
    const id = randomUUID();
    let result = f.api.begin(id, op, input);
    for (let i = 0; i < 10 && result.status === 'pending'; i++) {
      await new Promise(resolve => setImmediate(resolve)); result = f.api.take(id);
    }
    assert.notEqual(result.status, 'pending');
    return plain(result);
  };
  t.after(() => { for (const timer of f.timers) clearTimeout(timer); });
  return f;
}

test('the company Worker serves the exact verifier, adapter and scripts from the existing static export', async () => {
  assert.deepEqual(scripts, ['/js/shell-boot.js?v=__STAMP__', '/js/control-room/owner-local.js?v=__STAMP__']);
  for (const [path, type] of [['/auth/owner-local.html','text/html'], ...scripts.map(s => [s,'text/javascript']), ['/js/backend.js?v=__STAMP__','text/javascript']]) {
    const response = await companySiteResponse(new Request(origin + path), { PUBLIC_ORIGIN: 'https://fixture.invalid' }, async request => {
      assert.equal(request.url, 'https://fixture.invalid' + path);
      return new Response(source(new URL(request.url).pathname), { headers: { 'content-type': type } });
    });
    assert.equal(response.status, 200); assert.equal(response.headers.get('location'), null);
    assert.equal(await response.text(), source(new URL(path, view).pathname));
  }
  assert.equal(documentHtml.match(/<script\b/g)?.length, 2);
});

test('exact top-level verifier boots without network calls and fresh owner checks project only bounded identifiers', async t => {
  const f = fixture(t);
  assert.deepEqual(f.assets, ['/js/shell-boot.js','/js/control-room/owner-local.js','/js/backend.js']);
  assert.deepEqual(f.seen, []); assert.deepEqual(Object.keys(f.api).sort(), ['begin','take']);
  assert.equal(f.nodes.get('account-link').href, '/account.html?stay=1');
  const first = (await f.call()).result;
  assert.deepEqual(first, { owner_id: f.owner, org_id: f.house, session_id: first.session_id });
  assert.match(first.session_id, /^[0-9a-f-]{36}$/i); assert.notEqual(first.session_id, f.login);
  assert.deepEqual((await f.call()).result, first);
  assert.deepEqual(f.seen.map(s => s.url), [statusUrl,workspaceUrl,statusUrl,workspaceUrl]);
  for (const { init } of f.seen) {
    assert.equal(init.method, 'GET'); assert.equal(init.body, undefined);
    assert.equal(init.cache,'no-store'); assert.equal(init.credentials,'omit'); assert.equal(init.redirect,'error');
    assert.equal(init.headers.authorization, 'Bearer ' + JSON.parse(f.storage.get('mccdb_session')).access_token);
  }
  assert.equal((await f.call('verify_owner_local', { content: 'local prompt' })).code, 'REJECTED');
  for (const op of ['discover','submit','history','get','stop']) assert.equal((await f.call(op)).code, 'REJECTED');
  assert.equal(f.seen.length, 4);
});

test('live role removal, tenant mismatch, expiry and outage reject even after a successful owner check', async t => {
  const f = fixture(t);
  assert.equal((await f.call()).status,'ok');
  f.role = 'member'; assert.equal((await f.call()).code,'OWNER_REQUIRED');
  f.role = 'owner'; f.enabled = false; assert.equal((await f.call()).code,'OWNER_REQUIRED');
  f.enabled = true; f.operator = randomUUID(); assert.equal((await f.call()).code,'OWNER_REQUIRED');
  f.operator = f.owner; f.profile = randomUUID(); assert.equal((await f.call()).code,'OWNER_REQUIRED');
  f.profile = f.owner; f.storage.set('mcc.control.org',randomUUID()); assert.equal((await f.call()).code,'OWNER_REQUIRED');
  f.storage.set('mcc.control.org',f.house); f.http = 403; assert.equal((await f.call()).code,'OWNER_REQUIRED');
  f.http = 503; assert.equal((await f.call()).code,'UNAVAILABLE');
  f.http = 0; f.offline = true; assert.equal((await f.call()).code,'UNAVAILABLE');
  f.offline = false; f.signIn(f.owner,f.login,Math.floor(f.now / 1000) - 1);
  assert.equal((await f.call()).code,'OWNER_REQUIRED');
  assert.ok(f.seen.every(s => s.url === statusUrl || s.url === workspaceUrl));
});

test('changed account or workspace, expiry and sign-out discard an uncollected proof', async t => {
  const f = fixture(t);
  const stage = async () => {
    const id = randomUUID();
    assert.equal(f.api.begin(id,'verify_owner_local',{}).status,'pending');
    await new Promise(resolve => setImmediate(resolve));
    return id;
  };
  const first = (await f.call()).result;
  const changed = await stage();
  f.signIn(f.owner,randomUUID());
  assert.equal(f.api.take(changed).code,'CHANGED');
  const next = (await f.call()).result; assert.notEqual(next.session_id,first.session_id);
  const otherOrg = await stage();
  f.storage.set('mcc.control.org',randomUUID()); f.events.get('storage')({key:'mcc.control.org'});
  assert.equal(f.api.take(otherOrg).code,'CHANGED');
  f.storage.delete('mcc.control.org');
  const late = await stage(); f.now += 3001;
  assert.equal(f.api.take(late).code,'CHANGED');
  const logout = await stage(); await f.win.MCC_AUTH.signOut();
  assert.equal(f.api.take(logout).code,'OWNER_REQUIRED');
  assert.equal((await f.call()).code,'OWNER_REQUIRED');
  assert.equal(f.nodes.get('account-link').href, '/account.html?next=%2Fauth%2Fowner-local.html');
});

test('account change during verification, wrong origins, fragments and framed views cannot prove ownership', async t => {
  const f = fixture(t);
  let release;
  f.hold = new Promise(resolve => { release = resolve; });
  const id = randomUUID();
  assert.equal(f.api.begin(id,'verify_owner_local',{}).status,'pending');
  await new Promise(resolve => setImmediate(resolve));
  f.signIn(randomUUID(),randomUUID()); f.events.get('storage')({key:'mccdb_session'});
  release(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.api.take(id).code,'CHANGED');
  for (const options of [{url:view + '?x=1'},{url:view + '#access_token=unused'},{url:view.replace('mccluster.org','matthew.mccluster.org')},
    {url:origin + '/control.html#home:ask'},{framed:true}]) {
    const other = fixture(t, options);
    assert.equal(other.api, undefined); assert.equal(other.assets.length, 2); assert.equal(other.seen.length, 0);
  }
  const guest = fixture(t, {signedOut:true});
  assert.equal((await guest.call()).code,'OWNER_REQUIRED'); assert.equal(guest.seen.length,0);
});
