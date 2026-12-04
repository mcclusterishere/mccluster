// DESIGN ONLY. Run with node --test. No production imports, storage, network or real identity.
// Keys, authority records and observations below exist in one disposable test process.
// A P-256 signer models the enrolled Windows profile. This does not implement DPAPI,
// CNG, non-exportability or hardware identity. DPAPI CurrentUser protection is separate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';

const AUD = 'mccluster.windows.prime-local';
const SCOPES = ['chat.send', 'history.read'];
const MAX_TTL = 15 * 60_000, CHALLENGE_TTL = 10_000;
const MODEL = 'qwen3-vl:4b';
const bytes = value => Buffer.from(JSON.stringify(value));
const sha256 = data => createHash('sha256').update(data).digest('hex');
const fingerprint = key => sha256(key.export({ format: 'der', type: 'spki' }));
const p256 = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const es256 = key => ({ key, dsaEncoding: 'ieee-p1363' });
const requireThat = (ok, reason) => { if (!ok) throw new Error(reason); };
const same = (a, b) => a && b && JSON.stringify(a) === JSON.stringify(b);

// Fixed field order and domain in this executable proposal; verifiers never select
// algorithms or trusted keys from a request. Only known, primitive fields are encoded.
const BINDINGS = ['owner_id', 'org_id', 'node_id', 'worker_key_sha256', 'profile_id', 'profile_key_sha256', 'session_generation'];
const FIELDS = ['v', 'aud', 'issuer_key_id', 'grant_id', ...BINDINGS, 'process_id', 'scopes', 'issued_at', 'expires_at'];
const grantBytes = grant => bytes(['McCluster offline owner entitlement v1', ...FIELDS.map(key => grant[key])]);
const digest = packet => sha256(Buffer.concat([grantBytes(packet.grant), packet.signature]));
const exactFields = (value, fields) => value && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const checkFails = (fn, message) => assert.throws(fn, { message });

// Inputs come from independently authenticated status and workspace probes.
function connection(probes) {
  if (!Array.isArray(probes) || probes.length !== 2 || !Object.hasOwn(probes,0) || !Object.hasOwn(probes,1)) return 'unknown';
  if (probes.some(p => p === 401 || p === 403)) return 'denied';
  if (probes.every(p => p === 200)) return 'online';
  return probes.every(p => p === 'transport-loss') ? 'unreachable' : 'unknown';
}

function fixture() {
  const issuer = p256(), worker = generateKeyPairSync('ed25519'), profile = p256();
  const ownerA = randomUUID(), ownerB = randomUUID(), org = randomUUID(), thread = randomUUID();
  // Only the issuer's own registry can supply the owner-approved assignment.
  const assigned = Object.freeze({ owner_id: ownerA, org_id: org, node_id: 'node_' + fingerprint(worker.publicKey).slice(0, 32),
    worker_key_sha256: fingerprint(worker.publicKey), profile_id: randomUUID(),
    profile_key_sha256: fingerprint(profile.publicKey), session_generation: 1 });
  const account = { ...assigned, signed_in: true, opted_in: false };
  const authority = { probes: [200,200], enabled: false, enabled_org: true, approved: false,
    binding: { ...assigned }, subject: ownerA, workspace_subject: ownerA, recent_auth: true, session_until: 3_000_000, binding_until: 3_000_000,
    owners: new Set([ownerA, ownerB]), enrolled: true, owned: true, assigned: true,
    eligible: true, gpu: true, revoked: new Set() };
  const device = { prime_local: true, compatible: true, model: MODEL };
  const clock = { server: 2_000_000, wall: 2_000_000, mono: 1000, boot: randomUUID(), continuity: 'uninterrupted' };
  const scopes = new Map([[thread, { owner_id: ownerA, org_id: org, profile_id: assigned.profile_id }]]);
  function request(op = 'chat.send') {
    const route = { op, target: 'prime-local', node_id: assigned.node_id, thread_id: thread };
    return op === 'chat.send' ? { ...route, model: MODEL, content: 'Synthetic local question' } : route;
  }
  function currentBinding(g) { return account.signed_in && BINDINGS.every(k => g[k] === account[k]); }
  function makePacket(g, signer = issuer) {
    return { grant: g, signature: sign('sha256', grantBytes(g), es256(signer.privateKey)) };
  }
  // Private synthetic role signers, never application callbacks.
  const input = (domain, role, challenge) => bytes([domain, role, ...challenge]);
  const ISSUE = 'McCluster offline issuance proof v1', USE = 'McCluster offline local proof v1';
  function prove(challenge, w = worker, p = profile, domain = USE) {
    return { worker: sign(null, input(domain,'worker',challenge), w.privateKey),
      profile: sign('sha256', input(domain,'profile',challenge), es256(p.privateKey)) };
  }
  function validProof(domain, challenge, proof, binding) {
    return Buffer.isBuffer(proof?.worker) && Buffer.isBuffer(proof.profile) &&
      fingerprint(worker.publicKey) === binding.worker_key_sha256 && fingerprint(profile.publicKey) === binding.profile_key_sha256 &&
      verify(null, input(domain,'worker',challenge), worker.publicKey, proof.worker) &&
      verify('sha256', input(domain,'profile',challenge), es256(profile.publicKey), proof.profile);
  }
  function eligibleAccount() {
    return currentBinding(authority.binding) && authority.subject === account.owner_id && authority.workspace_subject === account.owner_id &&
      authority.owners.has(authority.subject) && authority.enabled_org;
  }
  function eligibleDevice() {
    return authority.enrolled && authority.owned && authority.assigned && authority.eligible && authority.gpu &&
      device.prime_local && device.compatible && device.model === MODEL;
  }
  const approved = () => authority.enabled && authority.approved && account.opted_in;
  // The synthetic issuer owns one transaction per process, separately from client memory.
  const issuerTransactions = new Map();
  function requireIssuance(ttl) {
    requireThat(connection(authority.probes) === 'online', 'online issuance required');
    requireThat(approved(), 'owner opt-in required');
    requireThat(eligibleAccount() && authority.recent_auth && authority.session_until > clock.server &&
      authority.binding_until > clock.server, 'account or assignment refused');
    requireThat(eligibleDevice(), 'eligible Prime GPU required');
    requireThat(Number.isSafeInteger(ttl) && ttl > 0 && ttl <= MAX_TTL, 'invalid lifetime');
  }
  function issuerChallenge(processId, ttl) {
    requireIssuance(ttl);
    const until = Math.min(clock.server + CHALLENGE_TTL, authority.session_until, authority.binding_until);
    const challenge = [randomBytes(32).toString('hex'), AUD, processId, ...BINDINGS.map(key => authority.binding[key]), ...SCOPES, ttl, until];
    issuerTransactions.set(processId, { challenge, ttl, until, server: clock.server });
    return [...challenge];
  }
  function issuerFinish(processId, challenge, proof) {
    const tx = issuerTransactions.get(processId);
    issuerTransactions.delete(processId); // atomically spend before either signature is validated
    requireThat(tx && same(tx.challenge, challenge) && clock.server >= tx.server && clock.server < tx.until, 'spent or expired issuance challenge');
    requireIssuance(tx.ttl);
    requireThat(same(challenge.slice(3, 3 + BINDINGS.length), BINDINGS.map(key => authority.binding[key])) &&
      validProof(ISSUE, challenge, proof, authority.binding), 'issuance proof refused');
    return makePacket({ v: 1, aud: AUD, issuer_key_id: fingerprint(issuer.publicKey), grant_id: randomUUID(), ...authority.binding,
      process_id: processId, scopes: [...SCOPES], issued_at: clock.server,
      expires_at: Math.min(clock.server + tx.ttl, authority.session_until, authority.binding_until) });
  }
  function openProcess() {
    const processId = randomUUID(); // fresh instance, never an OS PID or persisted secret
    const pending = new Map();
    let active = null, exchange = null;
    function discard() { active = null; exchange = null; pending.clear(); }
    function startIssue(ttl = MAX_TTL) {
      requireThat(clock.continuity === 'uninterrupted' && [clock.wall, clock.mono].every(Number.isSafeInteger) && clock.boot, 'continuity unknown');
      const start = { mono: clock.mono, wall: clock.wall, boot: clock.boot };
      const c = issuerChallenge(processId, ttl);
      exchange = { ...start, nonce: c[0] };
      return c;
    }
    function finishIssue(challenge, proof) {
      const start = exchange; exchange = null;
      const packet = issuerFinish(processId, challenge, proof), g = packet.grant;
      discard();
      requireThat(start?.nonce === challenge[0] && clock.continuity === 'uninterrupted' && clock.boot === start.boot &&
        clock.mono >= start.mono && clock.wall >= start.wall && clock.wall >= g.issued_at && clock.wall < g.expires_at &&
        clock.mono - start.mono < g.expires_at - g.issued_at, 'issuance response no longer usable');
      active = { hash: digest(packet), issuedMono: start.mono, lastMono: clock.mono, lastWall: clock.wall, boot: clock.boot };
      return packet;
    }
    function issue(ttl) {
      const c = startIssue(ttl);
      return finishIssue(c, prove(c, worker, profile, ISSUE));
    }
    function reconcile(packet) {
      requireThat(connection(authority.probes) !== 'unreachable', 'online reconciliation required');
      if (connection(authority.probes) !== 'online' || !approved() || !eligibleAccount() || !eligibleDevice() ||
          !BINDINGS.every(k => packet.grant[k] === authority.binding[k]) ||
          authority.session_until <= clock.server || authority.binding_until <= clock.server) {
        discard(); throw new Error('live reauthorization refused');
      }
      if (authority.revoked.has(packet.grant.grant_id)) { discard(); throw new Error('known revocation'); }
    }
    function validate(packet) {
      const g = packet.grant;
      requireThat(exactFields(g, FIELDS) && verify('sha256', grantBytes(g), es256(issuer.publicKey), packet.signature), 'untrusted grant');
      requireThat(g.v === 1 && g.aud === AUD && g.issuer_key_id === fingerprint(issuer.publicKey) && same(g.scopes, SCOPES) &&
        Number.isSafeInteger(g.issued_at) && Number.isSafeInteger(g.expires_at) &&
        g.expires_at > g.issued_at && g.expires_at - g.issued_at <= MAX_TTL, 'unsupported grant');
      requireThat(active && g.process_id === processId && active.hash === digest(packet), 'inactive grant');
      // The test can inject a known discontinuity or missing continuity evidence.
      // This is not a detector for an unobservable full-system snapshot rollback.
      if (clock.continuity !== 'uninterrupted' || clock.boot !== active.boot ||
          !Number.isSafeInteger(clock.wall) || !Number.isSafeInteger(clock.mono) ||
          clock.wall < active.lastWall || clock.mono < active.lastMono) {
        discard(); throw new Error('clock or continuity lost');
      }
      if (clock.wall >= g.expires_at || clock.mono - active.issuedMono >= g.expires_at - g.issued_at) {
        discard(); throw new Error('expired');
      }
      active.lastMono = clock.mono;
      active.lastWall = clock.wall;
      if (!account.opted_in || !currentBinding(g)) { discard(); throw new Error('local account changed'); }
      if (connection(authority.probes) !== 'unreachable') reconcile(packet);
    }
    function operationHash(g, r) {
      const chat = r.op === 'chat.send';
      const fields = ['op', 'target', 'node_id', 'thread_id', ...(chat ? ['model','content'] : [])];
      const partition = scopes.get(r.thread_id);
      requireThat(g.scopes.includes(r.op) && exactFields(r, fields) && r.target === 'prime-local' && r.node_id === g.node_id &&
        device.prime_local && device.compatible && (!chat || (device.model === MODEL && r.model === MODEL &&
        typeof r.content === 'string' && r.content.length > 0 && r.content.length <= 4096)), 'operation refused');
      requireThat(partition?.owner_id === g.owner_id && partition.org_id === g.org_id &&
        partition.profile_id === g.profile_id, 'thread partition mismatch');
      return sha256(bytes(['McCluster local operation v1', ...fields.map(key => r[key])]));
    }
    function challenge(packet, request) {
      validate(packet);
      const opHash = operationHash(packet.grant, request);
      for (const [nonce, record] of pending) if (clock.mono >= record.until) pending.delete(nonce);
      requireThat(pending.size < 8, 'too many outstanding challenges');
      const nonce = randomBytes(32).toString('hex');
      const challenge = [digest(packet), nonce, opHash];
      pending.set(nonce, { challenge, until: clock.mono + CHALLENGE_TTL });
      return [...challenge];
    }
    function use(packet, request, nonce, proof) {
      const record = pending.get(nonce);
      pending.delete(nonce); // atomically spend on the first attempt, including a bad proof
      validate(packet);
      requireThat(record && clock.mono < record.until, 'expired or consumed nonce');
      const expected = [digest(packet), nonce, operationHash(packet.grant, request)];
      requireThat(same(record.challenge, expected), 'operation changed');
      requireThat(validProof(USE, expected, proof, packet.grant), 'key proof refused');
      return true; // design verdict only; no chat, history read, GPU dispatch or output occurs
    }
    return { issue, startIssue, finishIssue, reconcile, challenge, use, signOut() { account.signed_in = false; account.session_generation++; discard(); } };
  }

  const run = openProcess();
  function enable() { authority.enabled = true; authority.approved = true; account.opted_in = true; }
  function act(packet, r = request(), runtime = run) {
    const c = runtime.challenge(packet, r);
    return runtime.use(packet, r, c[1], prove(c));
  }
  return { run, openProcess, request, prove, proveIssue: (c,w,p) => prove(c,w,p,ISSUE), worker, profile, makePacket, account, authority, device,
    clock, scopes, assigned, ownerB, enable, act };
}

test('issuance is disabled by default and requires a current owner, prior approval and explicit opt-in', () => {
  const f = fixture();
  checkFails(() => f.run.issue(), 'owner opt-in required');
  for (const [obj, prop] of [[f.authority,'enabled'], [f.authority,'approved'], [f.account,'opted_in']]) {
    f.enable(); obj[prop] = false; checkFails(() => f.run.issue(), 'owner opt-in required');
  }
  f.enable();
  f.authority.probes = ['transport-loss','transport-loss']; checkFails(() => f.run.issue(), 'online issuance required'); f.authority.probes = [200,200];
  f.account.signed_in = false; checkFails(() => f.run.issue(), 'account or assignment refused'); f.account.signed_in = true;
  f.authority.enabled_org = false; checkFails(() => f.run.issue(), 'account or assignment refused'); f.authority.enabled_org = true;
  f.authority.owners.delete(f.account.owner_id); checkFails(() => f.run.issue(), 'account or assignment refused');
  f.account.owner_id = f.authority.subject = f.authority.workspace_subject = f.ownerB; // a different, valid house owner, never assigned to this tuple
  assert.ok(f.authority.owners.has(f.ownerB)); checkFails(() => f.run.issue(), 'account or assignment refused');
});

test('issuer accepts only its registered exact owner, tenant, node, profile, both key pins and session generation', () => {
  const f = fixture(); f.enable();
  for (const key of BINDINGS) {
    const before = f.account[key];
    f.account[key] = key === 'session_generation' ? before + 1 : randomUUID();
    checkFails(() => f.run.issue(), 'account or assignment refused'); f.account[key] = before;
  }
  for (const k of ['enrolled','owned','assigned','eligible','gpu']) {
    f.authority[k] = false; checkFails(() => f.run.issue(), 'eligible Prime GPU required'); f.authority[k] = true;
  }
  for (const [key, value] of [['compatible',false],['prime_local',false],['model','unknown']]) {
    const before = f.device[key]; f.device[key] = value;
    checkFails(() => f.run.issue(), 'eligible Prime GPU required'); f.device[key] = before;
  }
  for (const ttl of [0, -1, MAX_TTL + 1, Infinity, 2.5]) checkFails(() => f.run.issue(ttl), 'invalid lifetime');
  f.clock.continuity = 'unknown'; checkFails(() => f.run.issue(), 'continuity unknown');
});

test('valid offline actions need new signatures from both enrolled keys for each operation', () => {
  const f = fixture(); f.enable();
  const packet = f.run.issue(); f.authority.probes = ['transport-loss','transport-loss'];
  for (const op of SCOPES) assert.equal(f.act(packet, f.request(op)), true);
  const request = f.request(), c = f.run.challenge(packet, request);
  for (const [w, p] of [[generateKeyPairSync('ed25519'), f.profile], [f.worker, p256()]]) {
    const fresh = f.run.challenge(packet, request);
    checkFails(() => f.run.use(packet, request, fresh[1], f.prove(fresh, w, p)), 'key proof refused');
    checkFails(() => f.run.use(packet, request, fresh[1], f.prove(fresh)), 'expired or consumed nonce');
  }
  const signature = f.prove(c);
  assert.ok(f.run.use(packet, request, c[1], signature));
  checkFails(() => f.run.use(packet, request, c[1], signature), 'expired or consumed nonce');
  const newNonce = f.run.challenge(packet, request);
  checkFails(() => f.run.use(packet, request, newNonce[1], signature), 'key proof refused');
  const stale = f.run.challenge(packet, request); f.clock.mono += CHALLENGE_TTL;
  checkFails(() => f.run.use(packet, request, stale[1], f.prove(stale)), 'expired or consumed nonce');
});

test('proofs bind the grant, action, model, exact thread and content and reject extra authority', () => {
  const f = fixture(); f.enable();
  const packet = f.run.issue(), r = f.request(), second = randomUUID();
  f.scopes.set(second, { ...f.scopes.get(r.thread_id) });
  for (const modified of [{ ...r, content: 'A different question' }, { ...r, thread_id: second }, f.request('history.read')]) {
    const c = f.run.challenge(packet, r);
    checkFails(() => f.run.use(packet, modified, c[1], f.prove(c)), 'operation changed');
  }
  for (const change of [{target:'ovh'}, {target:'connected'}, {op:'history.export'}, {op:'voice.capture'},
    {node_id:randomUUID()}, {model:'different'}, {tools:true}, {fallback:true}, {url:'https://invalid.test'}]) {
    checkFails(() => f.run.challenge(packet, { ...r, ...change }), 'operation refused');
  }
  const foreignPart = { ...f.scopes.get(r.thread_id), owner_id: f.ownerB };
  f.scopes.set(second, foreignPart);
  checkFails(() => f.run.challenge(packet,{...f.request('history.read'),thread_id:second}), 'thread partition mismatch');
  f.authority.probes = ['transport-loss','transport-loss'];
  f.device.compatible = false; checkFails(() => f.act(packet), 'operation refused');
  f.device.compatible = true; f.authority.probes = [200,200];
  const c = f.run.challenge(packet,r), previousProof = f.prove(c), next = f.run.issue(), fresh = f.run.challenge(next,r);
  checkFails(() => f.run.use(next,r,fresh[1],previousProof), 'key proof refused');
  checkFails(() => f.act(packet), 'inactive grant');
});

test('modified claims, an unpinned issuer, malformed scopes, extended lifetime and wrong audience are rejected', () => {
  const f = fixture(); f.enable(); const packet = f.run.issue();
  for (const change of [{ owner_id: f.ownerB }, { profile_id: randomUUID() }, { org_id: randomUUID() },
    { worker_key_sha256: fingerprint(p256().publicKey) }, { scopes: ['history.read'] }, { expires_at: packet.grant.expires_at + 1 }]) {
    checkFails(() => f.act({ ...packet, grant: { ...packet.grant, ...change } }), 'untrusted grant');
  }
  checkFails(() => f.act(f.makePacket(packet.grant, p256())), 'untrusted grant');
  for (const change of [{ aud: 'another app' }, { issuer_key_id: 'replacement' }, { v: 2 }, { scopes: ['chat.send','history.read','remote'] },
    { expires_at: packet.grant.expires_at + 1 }, { expires_at: packet.grant.issued_at }]) {
    checkFails(() => f.act(f.makePacket({ ...packet.grant, ...change })), 'unsupported grant');
  }
});

test('no renewal offline, and reaching either the wall or monotonic deadline ends the grant', () => {
  for (const timer of ['wall', 'mono']) {
    const f = fixture(); f.enable(); const packet = f.run.issue(); f.authority.probes = ['transport-loss','transport-loss'];
    f.clock[timer] += MAX_TTL - 1; assert.ok(f.act(packet));
    checkFails(() => f.run.issue(), 'online issuance required');
    f.clock[timer]++; checkFails(() => f.act(packet), 'expired');
    f.clock[timer] -= 2; checkFails(() => f.act(packet), 'inactive grant');
  }
});

test('reboot, process restart, wall rollback, monotonic rollback and reported continuity loss require fresh activation', () => {
  for (const [key, value] of [['wall',2_000_001], ['mono',1001], ['boot',randomUUID()],
    ['continuity','unknown'], ['continuity','snapshot restore reported']]) {
    const f = fixture(); f.enable(); const packet = f.run.issue(); f.authority.probes = ['transport-loss','transport-loss'];
    f.clock.wall += 3; f.clock.mono += 3; assert.ok(f.act(packet));
    const before = f.clock[key]; f.clock[key] = value;
    checkFails(() => f.act(packet), 'clock or continuity lost');
    f.clock[key] = before; checkFails(() => f.act(packet), 'inactive grant');
  }
  const f = fixture(); f.enable(); const packet = f.run.issue(); f.authority.probes = ['transport-loss','transport-loss'];
  const restarted = f.openProcess(); checkFails(() => f.act(packet, f.request(), restarted), 'inactive grant');
  checkFails(() => restarted.issue(), 'online issuance required');
});

test('local sign-out, withdrawn opt-in, changed account, tenant, keys, profile ID or generation invalidate pending proofs', () => {
  for (const key of ['opted_in', ...BINDINGS]) {
    const f = fixture(); f.enable(); const packet = f.run.issue(), r = f.request('history.read');
    const c = f.run.challenge(packet,r), proof = f.prove(c), before = f.account[key];
    f.account[key] = key === 'opted_in' ? false : key === 'session_generation' ? before + 1 : randomUUID();
    checkFails(() => f.run.use(packet,r,c[1],proof), 'local account changed');
    f.account[key] = before; checkFails(() => f.act(packet), 'inactive grant');
  }
  const f = fixture(); f.enable(); const packet = f.run.issue(); f.authority.probes = ['transport-loss','transport-loss'];
  f.run.signOut(); f.account.signed_in = true;
  checkFails(() => f.act(packet), 'inactive grant');
});

test('known revocation fails offline; a server revocation that has never reached this process cannot be known offline', () => {
  const f = fixture(); f.enable(); const packet = f.run.issue();
  f.authority.probes = ['transport-loss','transport-loss'];
  f.authority.revoked.add(packet.grant.grant_id);
  checkFails(() => f.run.reconcile(packet), 'online reconciliation required');
  assert.ok(f.act(packet)); // explicitly accepted residual window, bounded by both clocks
  f.authority.probes = [200,200]; checkFails(() => f.run.reconcile(packet), 'known revocation');
  f.authority.probes = ['transport-loss','transport-loss'];
  checkFails(() => f.act(packet), 'inactive grant');
});

test('only confirmed transport loss on both account probes permits offline; explicit denial takes precedence', () => {
  for (const [a,b,result] of [[200,200,'online'], ['transport-loss','transport-loss','unreachable'],
    [401,'transport-loss','denied'], ['transport-loss',403,'denied'], [200,403,'denied'],
    ['transport-loss',200,'unknown'], [200,'transport-loss','unknown'], ['transport-loss',500,'unknown'],
    ['tls-error','transport-loss','unknown'], ['parse-error',200,'unknown'], ['unknown','unknown','unknown']]) {
    assert.equal(connection([a,b]),result);
  }
});

test('the issuer requires both holder proofs and spends failed, successful and expired issuance transactions', () => {
  const f = fixture(); f.enable();
  for (const sign of [c => f.proveIssue(c,generateKeyPairSync('ed25519'),f.profile),
    c => f.proveIssue(c,f.worker,p256()), c => f.prove(c), () => ({})]) {
    const c = f.run.startIssue();
    checkFails(() => f.run.finishIssue(c,sign(c)), 'issuance proof refused');
    checkFails(() => f.run.finishIssue(c,f.proveIssue(c)), 'spent or expired issuance challenge');
  }
  const c = f.run.startIssue(), proof = f.proveIssue(c);
  assert.ok(f.act(f.run.finishIssue(c,proof)));
  checkFails(() => f.run.finishIssue(c,proof), 'spent or expired issuance challenge');
  const stale = f.run.startIssue(); f.clock.server += CHALLENGE_TTL;
  checkFails(() => f.run.finishIssue(stale,f.proveIssue(stale)), 'spent or expired issuance challenge');
  f.clock.wall = f.clock.server;
  const lost = f.run.startIssue(); f.authority.eligible = false;
  checkFails(() => f.run.finishIssue(lost,f.proveIssue(lost)), 'eligible Prime GPU required');
});

test('server caps by session and binding expiry; client charges issuance delay from request start', () => {
  for (const until of ['session_until','binding_until']) {
    const f = fixture(); f.enable(); f.authority[until] = f.clock.server + 1250;
    const c = f.run.startIssue(); f.clock.mono += 1000;
    const packet = f.run.finishIssue(c,f.proveIssue(c));
    assert.equal(packet.grant.issued_at,f.clock.server);
    assert.equal(packet.grant.expires_at,f.authority[until]);
    f.authority.probes = ['transport-loss','transport-loss'];
    f.clock.mono += 249; assert.ok(f.act(packet));
    f.clock.mono++; checkFails(() => f.act(packet), 'expired');
  }
  const f = fixture(); f.enable(); const slow = f.run.startIssue(500);
  f.clock.mono += 500;
  checkFails(() => f.run.finishIssue(slow,f.proveIssue(slow)), 'issuance response no longer usable');
  f.authority.recent_auth = false; checkFails(() => f.run.issue(), 'account or assignment refused');
});

test('reconnect rechecks owner, role, exact tuple, eligible node, opt-in and both account verdicts', () => {
  for (const deny of [
    f => { f.authority.subject = f.ownerB; }, f => { f.authority.workspace_subject = f.ownerB; },
    f => f.authority.owners.delete(f.account.owner_id),
    ...['enabled','approved','enabled_org','enrolled','owned','assigned','eligible','gpu'].map(key => f => { f.authority[key] = false; }),
    ...BINDINGS.map(key => f => { f.authority.binding[key] = randomUUID(); }),
    f => { f.authority.session_until = f.clock.server; }, f => { f.authority.binding_until = f.clock.server; },
    ...[[403,'transport-loss'],[401,200],[500,200],[200,'transport-loss'],['tls-error',200],[200,'parse-error']].map(probes =>
      f => { f.authority.probes = probes; })
  ]) {
    const f = fixture(); f.enable(); const packet = f.run.issue();
    f.authority.probes = ['transport-loss','transport-loss'];
    const r = f.request(), c = f.run.challenge(packet,r), proof = f.prove(c);
    f.authority.probes = [200,200]; deny(f);
    checkFails(() => f.run.use(packet,r,c[1],proof), 'live reauthorization refused');
    f.authority.probes = ['transport-loss','transport-loss'];
    checkFails(() => f.act(packet), 'inactive grant');
  }
});

test('proof held before sign-out cannot commit a send or reveal history after another login', () => {
  for (const op of SCOPES) {
    const f = fixture(); f.enable(); const packet = f.run.issue();
    f.authority.probes = ['transport-loss','transport-loss'];
    const r = f.request(op), c = f.run.challenge(packet,r), proof = f.prove(c);
    f.run.signOut(); f.account.signed_in = true;
    f.authority.probes = [200,200]; f.authority.binding.session_generation = f.account.session_generation;
    const next = f.run.issue(); assert.ok(f.act(next,r));
    checkFails(() => f.run.use(packet,r,c[1],proof), 'inactive grant');
    checkFails(() => f.run.use(next,r,c[1],proof), 'expired or consumed nonce');
  }
});
