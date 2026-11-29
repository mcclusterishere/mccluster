// Committed .blend renders (mccluster-blend-render/1): the contract, the
// service (approval, node selection by site, GPU requirement, idempotency,
// owner-only node listing) and the worker against a REAL Git repository in
// a temp folder (fetch of a missing commit, blob pins, folder extraction)
// with a SIMULATED Blender: the runner writes what gpu_guard.py and the
// render scripts write. No Blender, no GPU runs here; the real render is
// verified on a GPU node (docs/control-plane/PRODUCTION-PIPELINE.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createProductionService } from '../src/production/service.mjs';
import { memoryProductionStore } from '../src/production/store.mjs';
import {
  PRODUCTION_PROTOCOL, blendRenderJobKey, blendRenderRequirements, manifestHash, normalizeBlendRender,
  validateBlendRenderAgainstProject, validateRenderOutput, workerCapabilityFor
} from '../src/production/contract.mjs';
import { createProductionExecutor, loadExecutorConfig } from '../src/production/executor.mjs';
import { loadBlendConfig, recipeArgs, verifyGuard } from '../src/production/blend-render.mjs';
import { OWNED_ONLY_CAPABILITIES } from '../src/compute/protocol.mjs';
import { PRODUCTION_TOOLS, callProductionTool } from '../src/tools/production.mjs';
import { ORG, OWNER, EDITOR, VIEWER, project, memoryCompute } from './helpers/production-fixtures.mjs';

const BLEND = 'docs/hq/EU_HQ.blend';
const SCRIPT = 'docs/hq/render_review.py';
const COMMIT = 'a'.repeat(40);

function hqProject() {
  const p = project();
  p.assets.push(
    { asset_id: 'eu-hq-v2', version: 1, kind: 'repo_blend', path: BLEND, approved: true, editable: false, metadata: { repository: 'mccluster' } },
    { asset_id: 'eu-hq-draft', version: 1, kind: 'repo_blend', path: 'docs/hq/draft.blend', approved: false, metadata: { repository: 'mccluster' } },
    { asset_id: 'hq-review', version: 1, kind: 'blender_recipe', path: SCRIPT, approved: true, metadata: { repository: 'mccluster', blends: [BLEND] } },
    { asset_id: 'hq-unapproved', version: 1, kind: 'blender_recipe', path: SCRIPT, approved: false, metadata: { repository: 'mccluster' } }
  );
  return p;
}

function camerasManifest(overrides = {}) {
  return { project_id: 'get-it-back', render_id: 'hq-halo', repository: 'mccluster', commit: COMMIT, blend: BLEND, cameras: ['CAM_F06_HALO_CLOSE'], samples: 200, resolution: { width: 1920, height: 1080 }, node: 'prime', ...overrides };
}

function recipeManifest(overrides = {}) {
  return { project_id: 'get-it-back', render_id: 'hq-floors', repository: 'mccluster', commit: COMMIT, blend: BLEND, recipe: { id: 'hq-review', options: { views: ['F01_TOP', 'F06_EYE'], samples: 64 } }, ...overrides };
}

/* ---------- contract ---------- */

test('blend contract: named fields only, a full commit, cameras XOR recipe, GPU by default', () => {
  const m = normalizeBlendRender({ ...camerasManifest(), script: 'import os', command: 'rm -rf /', python: 'x', args: ['--x'] });
  for (const key of ['script', 'command', 'python', 'args']) assert.equal(key in m, false, key);
  assert.equal(m.mode, 'cameras');
  assert.equal(m.require_gpu, true);
  assert.equal(m.samples, 200);
  assert.deepEqual(blendRenderRequirements(m), { features: { gpu: true, site: 'prime' } });
  assert.equal(workerCapabilityFor('blend_render'), 'production.blend.cycles');
  assert.ok(OWNED_ONLY_CAPABILITIES.has('production.blend.cycles'), 'only an owner-enrolled node may lease it');
  assert.match(blendRenderJobKey(m), /^blend:get-it-back:hq-halo:aaaaaaaaaaaa:[0-9a-f]{24}$/);
  assert.equal(manifestHash(m), manifestHash(normalizeBlendRender(camerasManifest())));

  const r = normalizeBlendRender(recipeManifest());
  assert.equal(r.mode, 'recipe');
  assert.equal(r.samples, null);
  assert.deepEqual(r.recipe, { id: 'hq-review', options: { views: ['F01_TOP', 'F06_EYE'], samples: 64 } });
  assert.deepEqual(blendRenderRequirements(normalizeBlendRender(recipeManifest({ require_gpu: false }))), {});

  const bad = [
    [{ commit: 'main' }, /40-character/],
    [{ commit: 'a'.repeat(39) }, /40-character/],
    [{ blend: '../secrets.blend' }, /repo-relative/],
    [{ blend: 'C:/x/y.blend' }, /repo-relative/],
    [{ blend: 'docs/hq/notes.txt' }, /\.blend/],
    [{ cameras: ['Cam; rm -rf /'] }, /plain Blender object name/],
    [{ cameras: Array.from({ length: 65 }, (_, i) => `C${i}`) }, /at most 64/],
    [{ samples: 0 }, /samples/],
    [{ samples: 5000 }, /samples/],
    [{ resolution: { width: 10, height: 10 } }, /resolution/],
    [{ node: 'Prime Box' }, /node/],
    [{ repository: '../repo' }, /repository/],
    [{ recipe: { id: 'hq-review' } }, /not both/],
    [{ cameras: [] }, /either cameras/]
  ];
  for (const [patch, pattern] of bad) assert.throws(() => normalizeBlendRender(camerasManifest(patch)), pattern, JSON.stringify(patch));
  for (const [options, pattern] of [
    [{ outdir: 'C:/Windows' }, /set by the worker/],
    [{ python: 'evil.py' }, /set by the worker/],
    [{ views: 'a b; c' }, /integer, a short token/],
    [{ 'Bad-Key': 1 }, /plain name/],
    [{ views: [] }, /integer, a short token/]
  ]) assert.throws(() => normalizeBlendRender(recipeManifest({ recipe: { id: 'hq-review', options } })), pattern, JSON.stringify(options));
  assert.throws(() => normalizeBlendRender(recipeManifest({ samples: 64 })), /recipe\.options/);
});

test('blend contract: the project approves the .blend and the recipe', () => {
  const p = hqProject();
  assert.equal(validateBlendRenderAgainstProject(normalizeBlendRender(camerasManifest()), p).ok, true);
  const unregistered = validateBlendRenderAgainstProject(normalizeBlendRender(camerasManifest({ blend: 'docs/other/x.blend' })), p);
  assert.match(unregistered.errors[0], /not a registered repo_blend/);
  assert.match(validateBlendRenderAgainstProject(normalizeBlendRender(camerasManifest({ blend: 'docs/hq/draft.blend' })), p).errors[0], /not approved/);
  assert.match(validateBlendRenderAgainstProject(normalizeBlendRender(camerasManifest({ repository: 'here' })), p).errors[0], /not a registered repo_blend/);
  assert.equal(validateBlendRenderAgainstProject(normalizeBlendRender(recipeManifest()), p).ok, true);
  assert.match(validateBlendRenderAgainstProject(normalizeBlendRender(recipeManifest({ recipe: { id: 'hq-unapproved' } })), p).errors[0], /not approved/);
  assert.match(validateBlendRenderAgainstProject(normalizeBlendRender(recipeManifest({ recipe: { id: 'nope' } })), p).errors[0], /not a registered blender_recipe/);
  const wrongBlend = hqProject();
  wrongBlend.assets.push({ asset_id: 'eu-hq-copy', version: 1, kind: 'repo_blend', path: 'docs/hq/copy.blend', approved: true, metadata: { repository: 'mccluster' } });
  assert.match(validateBlendRenderAgainstProject(normalizeBlendRender(recipeManifest({ blend: 'docs/hq/copy.blend' })), wrongBlend).errors[0], /not approved for docs\/hq\/copy\.blend/);
});

/* ---------- service ---------- */

function setup({ live = null } = {}) {
  const store = memoryProductionStore({ projects: [hqProject()], orgOwners: [{ org_id: ORG, profile_id: OWNER.user_id }] });
  const compute = memoryCompute();
  if (live) compute.liveImplementations = async () => live;
  return { store, compute, svc: createProductionService({ store, compute }) };
}

const PRIME_LIVE = [
  { node_id: 'node_prime', node_name: 'Prime', capability: 'production.blend.cycles', implementation: 'blender.cycles.prime', backend: 'blender', model: 'Blender Cycles (GPU)', features: { gpu: true, site: 'prime', compute_device: 'HIP' }, labels: { site: 'prime', enrolled_trust: 'owned' }, inventory: { gpus: [{ name: 'AMD Radeon RX 7800 XT', vram_bytes: 17163091968 }] }, load: { leases: 0 }, last_seen_at: '2026-11-29T00:00:00Z' },
  { node_id: 'node_prime', node_name: 'Prime', capability: 'production.render.unreal', implementation: 'unreal.mrq.prime', features: { gpu: true }, labels: { site: 'prime' }, inventory: {}, load: {} },
  { node_id: 'ovh-primary', node_name: 'ovh-primary', capability: 'ai.chat', implementation: 'qwen3.8b.local', features: {}, labels: { site: 'ovh' }, inventory: {}, load: {} }
];

test('blend service: queues one owned GPU task pinned to the named site, idempotently', async () => {
  const { svc, compute } = setup({ live: PRIME_LIVE });
  const first = await svc.blendRenderSubmit({ orgId: ORG, actor: EDITOR, manifest: camerasManifest() });
  assert.equal(first.job.kind, 'blend_render');
  assert.equal(first.job.shot_id, 'hq-halo');
  assert.equal(first.job.engine, 'blender-cycles');
  assert.equal(first.job.status, 'queued');
  assert.deepEqual(first.warnings.filter((w) => /not online/.test(w)), []);
  const task = compute.tasks.get(first.job.compute_task_id);
  assert.equal(task.capability, 'production.blend.cycles');
  assert.deepEqual(task.requirements, { features: { gpu: true, site: 'prime' } });
  assert.equal(task.input.protocol, PRODUCTION_PROTOCOL);
  assert.equal(task.input.kind, 'blend_render');
  assert.equal(task.input.manifest_sha256, manifestHash(task.input.manifest));
  const again = await svc.blendRenderSubmit({ orgId: ORG, actor: OWNER, manifest: camerasManifest() });
  assert.equal(again.job.id, first.job.id);
  assert.equal(again.job.replayed, true);
  assert.equal(compute.tasks.size, 1);
  const otherCommit = await svc.blendRenderSubmit({ orgId: ORG, actor: OWNER, manifest: camerasManifest({ commit: 'b'.repeat(40) }) });
  assert.notEqual(otherCommit.job.id, first.job.id);
});

test('blend service: refusals and the offline-node warning', async () => {
  const { svc } = setup({ live: PRIME_LIVE });
  await assert.rejects(svc.blendRenderSubmit({ orgId: ORG, actor: VIEWER, manifest: camerasManifest() }), (e) => e.status === 403);
  await assert.rejects(svc.blendRenderSubmit({ orgId: ORG, actor: null, manifest: camerasManifest() }), (e) => e.status === 401);
  await assert.rejects(svc.blendRenderSubmit({ orgId: ORG, actor: OWNER, manifest: camerasManifest({ blend: 'docs/hq/draft.blend' }) }), (e) => e.status === 422 && e.code === 'PRODUCTION_BLEND_INVALID');
  await assert.rejects(svc.blendRenderSubmit({ orgId: ORG, actor: OWNER, manifest: recipeManifest({ recipe: { id: 'hq-unapproved' } }) }), (e) => e.status === 422);
  const offline = await svc.blendRenderSubmit({ orgId: ORG, actor: OWNER, manifest: camerasManifest({ node: 'shiloh' }) });
  assert.equal(offline.job.status, 'queued', 'a job for an offline node waits; it is not refused');
  assert.match(offline.warnings.join(' '), /node shiloh is not online .*\(online: prime\)/);
});

test('blend service: nodes.list is owner-only and shows production nodes with site and GPU', async () => {
  const { svc } = setup({ live: PRIME_LIVE });
  await assert.rejects(svc.nodesList({ orgId: ORG, actor: EDITOR }), (e) => e.status === 403);
  const { nodes } = await svc.nodesList({ orgId: ORG, actor: OWNER });
  assert.equal(nodes.length, 1, 'the OVH node advertises no production capability');
  assert.equal(nodes[0].site, 'prime');
  assert.deepEqual(nodes[0].gpus, [{ name: 'AMD Radeon RX 7800 XT', vram_bytes: 17163091968 }]);
  assert.deepEqual(nodes[0].capabilities.map((c) => c.capability).sort(), ['production.blend.cycles', 'production.render.unreal']);
  assert.equal(nodes[0].capabilities.find((c) => c.capability === 'production.blend.cycles').compute_device, 'HIP');
  const unwired = createProductionService({ store: memoryProductionStore({ projects: [], orgOwners: [{ org_id: ORG, profile_id: OWNER.user_id }] }), compute: memoryCompute() });
  assert.equal((await unwired.nodesList({ orgId: ORG, actor: OWNER })).available, false);
});

test('blend tools: two named tools, routed through the service, no script field anywhere', async () => {
  const names = PRODUCTION_TOOLS.map((t) => t.name);
  assert.ok(names.includes('core.production.blend.submit'));
  assert.ok(names.includes('core.production.nodes.list'));
  const schema = PRODUCTION_TOOLS.find((t) => t.name === 'core.production.blend.submit').inputSchema;
  const props = Object.keys(schema.properties.manifest.properties);
  for (const forbidden of ['script', 'command', 'args', 'python', 'path', 'cwd', 'env']) assert.equal(props.includes(forbidden), false, forbidden);
  assert.equal(schema.properties.manifest.additionalProperties, false);
  const { svc } = setup();
  const out = await callProductionTool('core.production.blend.submit', { org_id: ORG, manifest: camerasManifest() }, { actor: OWNER }, { svc });
  assert.equal(out.job.kind, 'blend_render');
  const catalog = JSON.parse(fs.readFileSync(new URL('../capabilities/catalog.json', import.meta.url), 'utf8'));
  for (const id of ['production.blend.submit', 'production.nodes.list']) {
    assert.ok(catalog.capabilities.some((c) => c.id === id), id);
    assert.ok(catalog.bindings.some((b) => b.capability === id && b.transport === 'local-control'), id);
  }
  const edge = fs.readFileSync(new URL('../../workers/mccluster-mcp/src/mcp.js', import.meta.url), 'utf8');
  assert.equal(edge.split("'production.blend.submit'").length - 1, 2, 'edge allowlist and house-org list');
});

/* ---------- worker, against a real Git repository ---------- */

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
}

function repoSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcc-blend-'));
  const origin = path.join(dir, 'origin');
  fs.mkdirSync(path.join(origin, 'docs', 'hq', 'textures'), { recursive: true });
  fs.mkdirSync(path.join(origin, 'private'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main', origin);
  fs.writeFileSync(path.join(origin, BLEND), 'BLENDER-v1');
  fs.writeFileSync(path.join(origin, 'docs', 'hq', 'textures', 'earth.png'), 'PNG');
  fs.writeFileSync(path.join(origin, SCRIPT), 'print("review v1")\n');
  fs.writeFileSync(path.join(origin, 'private', 'secret.blend'), 'BLENDER-secret');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '-m', 'v1');
  const c1 = git(origin, 'rev-parse', 'HEAD');
  // The worker's clone is taken now; c2 exists only on the remote.
  const clone = path.join(dir, 'clone');
  git(dir, 'clone', '-q', '--bare', origin, clone);
  fs.writeFileSync(path.join(origin, SCRIPT), 'print("review v2, not reviewed")\n');
  fs.writeFileSync(path.join(origin, BLEND), 'BLENDER-v2');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '-m', 'v2');
  const c2 = git(origin, 'rev-parse', 'HEAD');
  const root = path.join(dir, 'get-it-back');
  fs.mkdirSync(root);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const blender = path.join(bin, 'blender');
  fs.writeFileSync(blender, '');
  const blob = (c, p) => git(origin, 'rev-parse', `${c}:${p}`);
  return { dir, origin, clone, c1, c2, root, blender, blob };
}

function executorConfig(sb, overrides = {}) {
  return loadExecutorConfig({
    node_label: 'prime',
    projects: { 'get-it-back': sb.root },
    capabilities: ['production.blend.cycles'],
    tools: { blender: sb.blender },
    blender_gpu: { compute_device_type: 'HIP', require_device: 'Radeon' },
    blend_repositories: { mccluster: { git_dir: sb.clone, remote: 'origin', allowed_prefixes: ['docs/hq'] } },
    blender_recipes: {
      'hq-review': {
        repository: 'mccluster', script: SCRIPT, script_blob: sb.blob(sb.c1, SCRIPT), blends: [BLEND],
        options: { views: { type: 'list', max_items: 64 }, samples: { type: 'int', min: 1, max: 4096 }, res: { type: 'resolution' } },
        expect: { per_item_of: 'views', file: '{item}.png' }
      }
    },
    ...overrides
  });
}

function blendJob(raw) {
  const manifest = normalizeBlendRender(raw);
  return { capability: 'production.blend.cycles', input: { protocol: PRODUCTION_PROTOCOL, job_id: crypto.randomUUID(), kind: 'blend_render', manifest, manifest_sha256: manifestHash(manifest) } };
}

const RADEON = [{ name: 'AMD Radeon RX 7800 XT', type: 'HIP', use: true }, { name: 'AMD Ryzen 9 7900', type: 'CPU', use: false }];

// What gpu_guard.py plus the render script write, without Blender.
function simulatedBlender(calls, { devices = RADEON, gpuReady = true, device = 'GPU', engine = 'CYCLES', stills = null, fail = false, mutate = false } = {}) {
  return async (file, args, opts = {}) => {
    calls.push({ file, args, env: opts.env, cwd: opts.cwd });
    const guard = JSON.parse(fs.readFileSync(opts.env.MCC_BLENDER_GPU_GUARD, 'utf8'));
    const scripts = args.filter((_, i) => args[i - 1] === '--python');
    const tail = args.slice(args.indexOf('--') + 1);
    let names;
    let outdir;
    let result = null;
    if (path.basename(scripts[1]) === 'render_cameras.py') {
      const cam = JSON.parse(fs.readFileSync(tail[0], 'utf8'));
      names = cam.cameras.map((c) => `${c}.png`);
      outdir = cam.outdir;
      result = cam.result;
    } else {
      outdir = tail[tail.indexOf('--outdir') + 1];
      const views = tail.includes('--views') ? tail[tail.indexOf('--views') + 1].split(',') : ['A'];
      names = views.map((v) => `${v}.png`);
    }
    if (stills) names = stills;
    const renders = gpuReady ? names.map((n) => ({ scene: 'Scene', engine, device, camera: n.replace(/\.png$/, ''), frame: 1 })) : [];
    fs.writeFileSync(guard.report, JSON.stringify({ schema: 'mccluster-blender-gpu-guard/1', job_id: guard.job_id, blender_version: '4.2.0', compute_device_type: guard.compute_device_type, require_gpu: guard.require_gpu, devices, gpu_ready: gpuReady, renders, error: gpuReady ? null : 'RuntimeError: no HIP device is available' }));
    if (!gpuReady && guard.require_gpu) throw Object.assign(new Error('blender exited 3'), { code: 'ADAPTER_FAILED' });
    if (fail) throw Object.assign(new Error('blender exited 3'), { code: 'ADAPTER_FAILED', detail: 'Traceback' });
    fs.mkdirSync(outdir, { recursive: true });
    for (const n of names) { fs.writeFileSync(path.join(outdir, n), `img ${n}`); opts.onLine?.(`Saved: '${path.join(outdir, n)}'`); }
    if (result) fs.writeFileSync(result, JSON.stringify({ schema: 'mccluster-blend-cameras-result/1', job_id: guard.job_id, ok: true, rendered: names.map((n) => n.replace(/\.png$/, '')) }));
    if (mutate) fs.appendFileSync(args[args.indexOf('--disable-autoexec') + 1], 'saved!');
    return { code: 0 };
  };
}

test('blend worker: fetches the commit, extracts only its folder, renders named cameras on the GPU', async () => {
  const sb = repoSandbox();
  const calls = [];
  const ex = createProductionExecutor(executorConfig(sb), { runner: simulatedBlender(calls) });
  const raw = camerasManifest({ commit: sb.c2, cameras: ['CAM_F06_HALO_CLOSE', 'CAM_F06_EYE'], blend_blob: sb.blob(sb.c2, BLEND) });
  const job = blendJob(raw);
  const out = await ex.execute(job);
  assert.equal(out.ok, true, out.error);
  const v = validateRenderOutput(out);
  assert.deepEqual(v.source, { repository: 'mccluster', commit: sb.c2, blend: BLEND, blend_blob: sb.blob(sb.c2, BLEND), recipe: null, recipe_blob: null });
  assert.equal(v.device.gpu_verified, true);
  assert.match(v.device.adapter, /Radeon/);
  assert.deepEqual(v.outputs.filter((o) => o.kind === 'still').map((o) => o.label), ['CAM_F06_EYE.png', 'CAM_F06_HALO_CLOSE.png']);
  assert.ok(v.outputs.filter((o) => o.kind === 'still').every((o) => /^[0-9a-f]{64}$/.test(o.sha256)));
  assert.match(v.output_dir, new RegExp(`renders[\\\\/]blend[\\\\/]hq-halo[\\\\/]${sb.c2.slice(0, 12)}-${job.input.job_id.slice(0, 8)}-\\d{8}T\\d{6}Z$`));
  // The c2 commit was not in the clone: it was fetched. Only docs/hq was written out.
  const src = path.join(sb.root, 'jobs', job.input.job_id, 'src');
  assert.equal(fs.readFileSync(path.join(src, BLEND), 'utf8'), 'BLENDER-v2');
  assert.ok(fs.existsSync(path.join(src, 'docs', 'hq', 'textures', 'earth.png')));
  assert.equal(fs.existsSync(path.join(src, 'private')), false, 'nothing outside the .blend\'s folder');
  // The command line: fixed adapters, autoexec off, factory startup, no job-supplied script.
  const { args, env } = calls[0];
  assert.deepEqual(args.slice(0, 3), ['-b', '--factory-startup', '--disable-autoexec']);
  assert.equal(path.basename(args[args.indexOf('--python') + 1]), 'gpu_guard.py');
  assert.equal(path.basename(args[args.lastIndexOf('--python') + 1]), 'render_cameras.py');
  assert.deepEqual(Object.keys(env), ['MCC_BLENDER_GPU_GUARD']);
  assert.equal(ex.progress(job.input.job_id).frames_done, 2);
  assert.deepEqual(ex.ready().blend, { repositories: ['mccluster'], recipes: ['hq-review'], compute_device_type: 'HIP', require_device: 'Radeon' });
});

test('blend worker: a recipe runs only at the pinned script blob, with typed options', async () => {
  const sb = repoSandbox();
  const calls = [];
  const ex = createProductionExecutor(executorConfig(sb), { runner: simulatedBlender(calls) });
  const ok = await ex.execute(blendJob(recipeManifest({ commit: sb.c1, recipe: { id: 'hq-review', options: { views: ['F01_TOP', 'F06_HALO_CLOSE'], samples: 200, res: '1920x1080' } } })));
  assert.equal(ok.ok, true, ok.error);
  assert.equal(ok.source.recipe_blob, sb.blob(sb.c1, SCRIPT));
  const tail = calls[0].args.slice(calls[0].args.indexOf('--') + 1);
  assert.equal(tail[0], '--outdir');
  assert.deepEqual(tail.slice(2), ['--views', 'F01_TOP,F06_HALO_CLOSE', '--samples', '200', '--res', '1920x1080']);
  assert.equal(path.basename(calls[0].args[calls[0].args.lastIndexOf('--python') + 1]), 'render_review.py');
  // At c2 the script changed: the owner has not pinned that content.
  await assert.rejects(ex.execute(blendJob(recipeManifest({ commit: sb.c2 }))), (e) => e.code === 'RECIPE_NOT_PINNED' && e.status === 409);
  // Options outside the pin are refused before Blender starts.
  await assert.rejects(ex.execute(blendJob(recipeManifest({ commit: sb.c1, recipe: { id: 'hq-review', options: { bounces: 4 } } }))), (e) => e.code === 'RECIPE_OPTION_REFUSED');
  await assert.rejects(ex.execute(blendJob(recipeManifest({ commit: sb.c1, recipe: { id: 'hq-review', options: { samples: 9999 } } }))), (e) => e.code === 'RECIPE_OPTION_REFUSED');
  await assert.rejects(ex.execute(blendJob(recipeManifest({ commit: sb.c1, recipe: { id: 'unpinned' } }))), (e) => e.code === 'RECIPE_NOT_ON_NODE');
  assert.equal(calls.length, 1);
  // A view the recipe did not write fails the job's checks.
  const short = createProductionExecutor(executorConfig(sb), { runner: simulatedBlender([], { stills: ['F01_TOP.png'] }) });
  const partial = await short.execute(blendJob(recipeManifest({ commit: sb.c1 })));
  assert.equal(partial.ok, false);
  assert.match(partial.error, /stills: missing 1 of 2: F06_EYE\.png/);
});

test('blend worker: no GPU, a CPU render or a non-Cycles render fails as GPU_NOT_VERIFIED, never a CPU fallback', async () => {
  const sb = repoSandbox();
  const cases = [
    [{ gpuReady: false, devices: [{ name: 'AMD Ryzen 9 7900', type: 'CPU', use: false }] }, /no HIP device/],
    [{ device: 'CPU' }, /did not run as Cycles on the GPU/],
    [{ engine: 'BLENDER_EEVEE_NEXT' }, /did not run as Cycles on the GPU/],
    [{ devices: [{ name: 'NVIDIA RTX 4090', type: 'HIP', use: true }] }, /no enabled GPU matches Radeon/]
  ];
  for (const [sim, pattern] of cases) {
    const ex = createProductionExecutor(executorConfig(sb), { runner: simulatedBlender([], sim) });
    await assert.rejects(ex.execute(blendJob(camerasManifest({ commit: sb.c1 }))), (e) => e.code === 'GPU_NOT_VERIFIED' && pattern.test(e.message), JSON.stringify(sim));
  }
  const cpuAllowed = createProductionExecutor(executorConfig(sb), { runner: simulatedBlender([], { device: 'CPU' }) });
  const out = await cpuAllowed.execute(blendJob(camerasManifest({ commit: sb.c1, require_gpu: false })));
  assert.equal(out.ok, true);
  assert.equal(out.device.gpu_verified, false);
  const noType = createProductionExecutor(executorConfig(sb, { blender_gpu: {} }), { runner: simulatedBlender([]) });
  await assert.rejects(noType.execute(blendJob(camerasManifest({ commit: sb.c1 }))), (e) => e.code === 'GPU_NOT_CONFIGURED');
});

test('blend worker: refuses what the owner did not allow and anything tampered', async () => {
  const sb = repoSandbox();
  const calls = [];
  const ex = createProductionExecutor(executorConfig(sb), { runner: simulatedBlender(calls) });
  await assert.rejects(ex.execute(blendJob(camerasManifest({ commit: sb.c1, blend: 'private/secret.blend' }))), (e) => e.code === 'BLEND_NOT_ALLOWED');
  await assert.rejects(ex.execute(blendJob(camerasManifest({ commit: sb.c1, repository: 'here' }))), (e) => e.code === 'REPOSITORY_NOT_ON_NODE');
  await assert.rejects(ex.execute(blendJob(camerasManifest({ commit: sb.c1, blend_blob: sb.blob(sb.c2, BLEND) }))), (e) => e.code === 'BLEND_VERSION_MISMATCH');
  await assert.rejects(ex.execute(blendJob(camerasManifest({ commit: 'f'.repeat(40) }))), (e) => e.code === 'COMMIT_FETCH_FAILED' && e.retryable === true);
  await assert.rejects(ex.execute(blendJob(camerasManifest({ commit: sb.c1, blend: 'docs/hq/missing.blend' }))), (e) => e.code === 'BLEND_NOT_AT_COMMIT');
  const tampered = blendJob(camerasManifest({ commit: sb.c1 }));
  tampered.input.manifest.cameras.push('Extra');
  await assert.rejects(ex.execute(tampered), (e) => e.code === 'MANIFEST_TAMPERED');
  const sneaky = blendJob(camerasManifest({ commit: sb.c1 }));
  sneaky.input.manifest.script = 'import os';
  sneaky.input.manifest_sha256 = manifestHash(sneaky.input.manifest);
  await assert.rejects(ex.execute(sneaky), (e) => e.code === 'MANIFEST_TAMPERED', 'a field the contract does not name changes the normalized hash');
  assert.equal(calls.length, 0, 'Blender never started');
  const saver = createProductionExecutor(executorConfig(sb), { runner: simulatedBlender([], { mutate: true }) });
  await assert.rejects(saver.execute(blendJob(camerasManifest({ commit: sb.c1 }))), (e) => e.code === 'MASTER_MODIFIED');
});

test('blend config: owner pins are checked at start', () => {
  const base = { blend_repositories: { mccluster: { git_dir: path.resolve('/tmp/x'), allowed_prefixes: ['docs/hq'] } } };
  assert.throws(() => loadBlendConfig({ blend_repositories: { mccluster: { git_dir: 'relative', allowed_prefixes: ['docs'] } } }), /absolute git_dir/);
  assert.throws(() => loadBlendConfig({ blend_repositories: { mccluster: { git_dir: path.resolve('/tmp/x'), allowed_prefixes: ['../up'] } } }), /allowed_prefixes/);
  assert.throws(() => loadBlendConfig({ ...base, blender_recipes: { r: { repository: 'mccluster', script: SCRIPT } } }), /pin script_blob/);
  assert.throws(() => loadBlendConfig({ ...base, blender_recipes: { r: { repository: 'mccluster', script: SCRIPT, script_blob: 'a'.repeat(40), options: { outdir: { type: 'int' } } } } }), /not allowed/);
  assert.throws(() => loadBlendConfig({ ...base, blender_recipes: { r: { repository: 'mccluster', script: SCRIPT, script_blob: 'a'.repeat(40), options: { cmd: { type: 'string' } } } } }), /type must be/);
  assert.throws(() => loadBlendConfig({ blender_gpu: { compute_device_type: 'VULKAN' } }), /compute_device_type/);
  const cfg = loadBlendConfig({ ...base, blender_recipes: { r: { repository: 'mccluster', script: SCRIPT, script_blob: 'a'.repeat(40), options: { views: { type: 'list' } } } } });
  assert.deepEqual(recipeArgs(cfg.recipes.r, { views: ['A', 'B'] }, '/out').args, ['--outdir', '/out', '--views', 'A,B']);
  assert.equal(verifyGuard(null, { requireGpu: true }).pass, false);
});
