import { randomUUID } from 'node:crypto';
import { prim2ChatConfigured } from '../compute/prim2-chat.mjs';
import { repoHealth } from '../executors/repo-health.mjs';
import { enqueueJob } from '../supabase.mjs';
import { researchWeb } from './research.mjs';
import { coreResume } from './resume.mjs';
import { previewConfigured } from '../preview-policy.mjs';
import { computeTaskById } from '../compute/store.mjs';
import { ONTOLOGY_TOOLS, callOntologyTool } from './ontology.mjs';
import { INGESTION_TOOLS, callIngestionTool } from './ingestion.mjs';
import { activeMeetingTools, callMeetingTool } from './meeting.mjs';
import { submitResidentAiTurn, getResidentAiTurn, stopResidentAiTurn } from '../resident-ai.mjs';
import { DEVICE_TOOLS, callDeviceTool } from './devices.mjs';
import { PAIR_TOOLS, callPairTool } from './pairs.mjs';
import { OWNER_TARGETS, requireWorkspaceOwner } from '../compute/owner-routing.mjs';
import { WORKSTREAM_TOOLS, callWorkstreamTool } from './workstream.mjs';
import { PRODUCTION_TOOLS, callProductionTool } from './production.mjs';
import { GAME_LORE_INPUT_SCHEMA, readGameLore } from '../game-lore.mjs';
import { DISPATCH_TOOLS, callDispatchTool, dispatchDependencies } from './dispatch.mjs';

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PREVIEW_CONFIGURED = previewConfigured();

function text(value, max = 20000) {
  return String(value ?? '').trim().slice(0, max);
}

function requireRepo(value) {
  const repo = text(value, 500);
  if (!REPO.test(repo)) throw Object.assign(new Error('repository must be owner/repo'), { status: 400 });
  return repo;
}

function requireOrg(value) {
  const orgId = text(value, 100);
  if (!orgId) throw Object.assign(new Error('org_id is required'), { status: 400 });
  return orgId;
}

const BASE_TOOLS = [
  {
    name: 'core.game.lore.read', title: 'Read city lore',
    description: 'Read the versioned city manifest or bounded authored business, NPC, item, brand and portal records. Read-only release data; no private memory, inference or purchases.',
    inputSchema: GAME_LORE_INPUT_SCHEMA
  },
  {
    /* The rehydration call. A fresh model session — or the same one
       after its context window rolled — asks this first and gets the
       durable state it lost, instead of re-deriving it or asking the
       owner. Read-only by construction: a session that has just lost
       its memory is the worst possible moment to take an action. */
    name: 'core.resume', title: 'Resume a McCluster working session',
    description: 'Return the current workspace, running/queued work, stale leases, pending approvals, checkpointed workstreams (branch, pull request, decisions, next step), capability catalog version, system health and exact deploy commit. Read-only; queues and changes nothing.',
    inputSchema: { type: 'object', required: ['org_id'], properties: { org_id: { type: 'string' }, since_hours: { type: 'integer', minimum: 1, maximum: 168 }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, additionalProperties: false }
  },
  {
    name: 'core.compute.task.get', title: 'Read compute task',
    description: 'Read one durable compute task owned by the requested organization, including status, result, and error. Read-only.',
    inputSchema: { type: 'object', required: ['org_id', 'task_id'], properties: { org_id: { type: 'string' }, task_id: { type: 'string' } }, additionalProperties: false }
  },
  {
    name: 'core.ai.turn.submit', title: 'Submit durable McCluster conversation turn',
    description: 'Atomically persist a resident McCluster user turn and queue VPS-owned inference. Once accepted, the browser may disconnect without canceling the turn.',
    inputSchema: {
      type: 'object',
      required: ['org_id', 'thread_id', 'message_id', 'content'],
      properties: {
        org_id: { type: 'string' },
        thread_id: { type: 'string' },
        message_id: { type: 'string' },
        content: { type: 'string', minLength: 1, maxLength: 12000 },
        input_mode: { type: 'string', enum: ['text', 'voice'] },
        images: { type: 'array', maxItems: 2, description: 'base64 JPEG/PNG/WebP, each <=200000 decoded bytes, sniffed from bytes; the turn then runs on a vision implementation', items: { type: 'string', contentEncoding: 'base64', maxLength: 266668 } },
        allow_browser: { type: 'boolean', description: 'Owner session only: lets this turn drive the owner\'s node browser on allowlisted sites (browser_act).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'core.ai.turn.get', title: 'Read durable McCluster conversation turn',
    description: 'Read the VPS-owned resident AI job plus its persisted user and assistant messages. Read-only.',
    inputSchema: {
      type: 'object',
      required: ['org_id', 'turn_id'],
      properties: { org_id: { type: 'string' }, turn_id: { type: 'string' } },
      additionalProperties: false
    }
  },
  {
    name: 'core.repo.inspect', title: 'Inspect repository',
    description: 'Read cloned repository state and optionally run already-installed contract tests without modifying source.',
    inputSchema: { type: 'object', required: ['repository'], properties: { repository: { type: 'string' }, tests: { type: 'boolean' }, dependency_review: { type: 'boolean' } }, additionalProperties: false }
  },
  {
    name: 'core.objective.plan', title: 'Plan bounded objective DAG',
    description: 'Queue a dependency-aware plan of safe unattended analysis/inspection work. The planner cannot create code, deploy, communicate, spend, or mutate production.',
    inputSchema: { type: 'object', required: ['org_id', 'objective'], properties: { org_id: { type: 'string' }, objective: { type: 'string' }, target_id: { type: 'string' }, max_steps: { type: 'integer', minimum: 1, maximum: 12 }, since_hours: { type: 'integer', minimum: 1, maximum: 168 }, priority: { type: 'number' } }, additionalProperties: false }
  },
  {
    name: 'core.lyrics.align', title: 'Time lyrics to a release',
    description: 'Queue the owned lyric machine for one uploaded release: Demucs vocal separation, faster-whisper, the creator\'s lyric sheet (or TTML/LRC) mapped to the audio, wav2vec2 word alignment. Writes unreviewed timed lyrics; never replaces lyrics the owner reviewed.',
    inputSchema: { type: 'object', required: ['org_id', 'track_id'], properties: { org_id: { type: 'string' }, track_id: { type: 'string' }, priority: { type: 'number' } }, additionalProperties: false }
  },
  {
    name: 'core.stems.separate', title: 'Separate a track into stems',
    description: 'Queue owned Demucs separation of one track into every instrument (vocals, drums, bass, guitar, piano, other) plus an instrumental, stored privately in mcc-gated-audio/stems/<track_key>/ with a manifest. Shelf tracks by slug, uploads by creator track id.',
    inputSchema: { type: 'object', required: ['org_id'], properties: { org_id: { type: 'string' }, track_key: { type: 'string' }, src: { type: 'string' }, track_id: { type: 'string' }, priority: { type: 'number' } }, additionalProperties: false }
  },
  {
    name: 'core.code.build', title: 'Build code change',
    description: 'Queue an isolated autonomous code change that can produce a draft branch/PR but never auto-merge.',
    inputSchema: { type: 'object', required: ['org_id', 'repository', 'task'], properties: { org_id: { type: 'string' }, repository: { type: 'string' }, task: { type: 'string' }, title: { type: 'string' }, allowed_paths: { type: 'array', items: { type: 'string' } }, priority: { type: 'number' } } }
  },
  {
    name: 'core.game.build', title: 'Build game experience',
    description: 'Queue the durable PRIM3 autonomous production loop with budget and owner-review gates.',
    inputSchema: { type: 'object', required: ['org_id', 'brief'], properties: { org_id: { type: 'string' }, brief: { type: 'string' }, repository: { type: 'string' }, campaign: { type: 'string' }, budget_cents: { type: 'number', minimum: 0 }, preference: { type: 'string', enum: ['quality', 'balanced', 'speed', 'price'] }, priority: { type: 'number' } } }
  },
  {
    name: 'core.world.generate', title: 'Generate navigable world',
    description: 'Queue a world-focused PRIM3 production workflow that generates environment direction plus reusable 3D modules and requires owner approval before Godot implementation.',
    inputSchema: { type: 'object', required: ['org_id', 'prompt'], properties: { org_id: { type: 'string' }, prompt: { type: 'string' }, repository: { type: 'string' }, campaign: { type: 'string' }, budget_cents: { type: 'number', minimum: 0 }, preference: { type: 'string', enum: ['quality', 'balanced', 'speed', 'price'] }, references: { type: 'array' }, priority: { type: 'number' } } }
  },
  {
    name: 'core.research.web', title: 'Research the public web',
    description: 'Run bounded public web discovery with timestamped provenance, preferring a configured search API and falling back to no-key public search.',
    inputSchema: { type: 'object', required: ['objective'], properties: { objective: { type: 'string' }, source_constraints: { type: 'object' }, limit: { type: 'integer', minimum: 1, maximum: 10 } } }
  }
];

const OWNER_WORKSPACE_ENABLED = process.env.CORE_OWNER_AI_WORKSPACE_ENABLED === '1';
if (OWNER_WORKSPACE_ENABLED) {
  BASE_TOOLS.push(...DEVICE_TOOLS, ...PAIR_TOOLS);
  const submit = BASE_TOOLS.find(tool => tool.name === 'core.ai.turn.submit');
  Object.assign(submit.inputSchema.properties, {
    route: { type: 'object', properties: { mode: { type: 'string', enum: ['auto', 'node', 'pair', ...(prim2ChatConfigured() ? ['prim2'] : [])] }, target: { type: 'string', enum: OWNER_TARGETS, description: 'An explicit inference-only target pinned to node_id.' }, node_id: { type: 'string' }, pair_id: { type: 'string' }, implementation: { type: 'string' } }, additionalProperties: false },
    review_of_turn_id: { type: 'string' },
  });
  BASE_TOOLS.push({ name: 'core.ai.turn.stop', title: 'Stop a saved conversation run', description: 'Stop an owner conversation run, cancel its outstanding compute leases and fence late results.', inputSchema: { type: 'object', required: ['org_id', 'turn_id'], properties: { org_id: { type: 'string' }, turn_id: { type: 'string' } }, additionalProperties: false } });
}

BASE_TOOLS.push(...ONTOLOGY_TOOLS, ...INGESTION_TOOLS, ...WORKSTREAM_TOOLS, ...DISPATCH_TOOLS, ...PRODUCTION_TOOLS);
BASE_TOOLS.push(...activeMeetingTools());

if (PREVIEW_CONFIGURED) {
  BASE_TOOLS.push({
    name: 'core.deploy.preview', title: 'Deploy non-production preview',
    description: 'Queue an approved ref as a temporary static preview on McCluster-owned compute; production deployment is never requested.',
    inputSchema: { type: 'object', required: ['org_id', 'repository', 'ref'], properties: { org_id: { type: 'string' }, repository: { type: 'string' }, ref: { type: 'string' }, directory: { type: 'string' }, output_dir: { type: 'string' }, ttl_hours: { type: 'number', minimum: 1, maximum: 168 }, priority: { type: 'number' } } }
  });
}

export const CONTROL_TOOLS = Object.freeze(BASE_TOOLS);

export async function callControlTool(name, args = {}, options = {}) {
  if (DEVICE_TOOLS.some(tool => tool.name === name)) {
    if (!OWNER_WORKSPACE_ENABLED) throw Object.assign(new Error('Owner workspace release is pending'), { status: 503, code: 'AI_WORKSPACE_RELEASE_PENDING' });
    return callDeviceTool(name, args, options);
  }
  if (PAIR_TOOLS.some(tool => tool.name === name)) {
    if (!OWNER_WORKSPACE_ENABLED) throw Object.assign(new Error('Owner workspace release is pending'), { status: 503, code: 'AI_WORKSPACE_RELEASE_PENDING' });
    return callPairTool(name, args, options);
  }
  if (name === 'core.ai.turn.stop') {
    if (!OWNER_WORKSPACE_ENABLED) throw Object.assign(new Error('Owner workspace release is pending'), { status: 503, code: 'AI_WORKSPACE_RELEASE_PENDING' });
    return stopResidentAiTurn({ orgId: args.org_id, turnId: args.turn_id, actor: options.actor });
  }
  if (name === 'core.ai.turn.submit' || name === 'core.ai.turn.get') {
    requireWorkspaceOwner(args.org_id, options.actor);
    if (args.route !== undefined && !OWNER_WORKSPACE_ENABLED) throw Object.assign(new Error('Owner workspace release is pending'), { status: 503, code: 'AI_WORKSPACE_RELEASE_PENDING' });
  }
  if (name === 'core.game.lore.read') return readGameLore(args);

  if (name === 'core.resume') {
    return coreResume({
      orgId: requireOrg(args.org_id),
      sinceHours: Math.min(168, Math.max(1, Number(args.since_hours || 24))),
      limit: Math.min(50, Math.max(1, Number(args.limit || 25)))
    });
  }

  if (name === 'core.compute.task.get') {
    const orgId = requireOrg(args.org_id);
    const taskId = text(args.task_id, 100);
    if (!taskId) throw Object.assign(new Error('task_id is required'), { status: 400 });
    const task = await computeTaskById({ orgId, taskId });
    if (!task) throw Object.assign(new Error('compute task not found'), { status: 404 });
    return { task };
  }

  if (name === 'core.ai.turn.submit') {
    return submitResidentAiTurn({
      orgId: requireOrg(args.org_id),
      threadId: args.thread_id,
      messageId: args.message_id,
      content: args.content,
      inputMode: args.input_mode,
      images: args.images,
      allowBrowser: args.allow_browser === true,
      actor: options?.actor,
      route: args.route,
      reviewOfTurnId: args.review_of_turn_id,
    });
  }

  if (name === 'core.ai.turn.get') {
    return getResidentAiTurn({
      orgId: requireOrg(args.org_id),
      turnId: args.turn_id,
    });
  }

  if (name === 'core.repo.inspect') {
    const repository = requireRepo(args.repository);
    return repoHealth({ id: `tool-${randomUUID()}`, target_id: repository, input: { tests: args.tests === true, dependency_review: args.dependency_review === true } });
  }

  if (name === 'core.research.web') return researchWeb(args);

  if (name === 'core.objective.plan') {
    const orgId = requireOrg(args.org_id);
    const objective = text(args.objective, 12_000);
    if (!objective) throw Object.assign(new Error('objective is required'), { status: 400 });
    const targetId = text(args.target_id || 'McCluster', 500) || 'McCluster';
    const maxSteps = Math.min(12, Math.max(1, Number(args.max_steps || 8)));
    const sinceHours = Math.min(168, Math.max(1, Number(args.since_hours || 48)));
    const job = await enqueueJob({
      orgId,
      jobType: 'objective_plan',
      targetType: 'objective',
      targetId,
      priority: Math.min(100, Math.max(0, Number(args.priority ?? 70))),
      maxAttempts: 3,
      input: { objective, max_steps: maxSteps, since_hours: sinceHours },
    });
    return {
      queued: true,
      job_id: job.id,
      job_type: job.job_type,
      objective,
      max_steps: maxSteps,
      safety: {
        child_job_types: ['repo_health', 'local_analysis'],
        code_changes: false,
        deploys: false,
        communications: false,
        spending: false,
        production_mutation: false,
      },
    };
  }

  if (name === 'core.lyrics.align') {
    const orgId = requireOrg(args.org_id);
    const trackId = text(args.track_id, 80);
    if (!/^[0-9a-f-]{36}$/i.test(trackId)) throw Object.assign(new Error('track_id must be a creator track uuid'), { status: 400 });
    const job = await enqueueJob({ orgId, jobType: 'lyrics_align', targetType: 'creator_track', targetId: trackId, priority: Math.min(100, Math.max(0, Number(args.priority ?? 40))), maxAttempts: 2, input: { track_id: trackId, trigger: 'tool' } });
    return { queued: true, job_id: job.id, job_type: job.job_type, track_id: trackId, safety: { paid_provider: false, overwrites_reviewed_lyrics: false } };
  }

  if (name === 'core.stems.separate') {
    const orgId = requireOrg(args.org_id);
    const trackId = text(args.track_id, 80);
    const creator = /^[0-9a-f-]{36}$/i.test(trackId);
    const trackKey = creator ? `ct-${trackId.toLowerCase()}` : text(args.track_key, 80);
    if (!creator && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(trackKey)) throw Object.assign(new Error('track_key (shelf slug) or track_id (upload) is required'), { status: 400 });
    const input = creator ? { source: 'creator', track_id: trackId } : { source: 'shelf', track_key: trackKey, src: text(args.src, 200) || undefined };
    const job = await enqueueJob({ orgId, jobType: 'stems_separate', targetType: 'stems', targetId: trackKey, priority: Math.min(100, Math.max(0, Number(args.priority ?? 35))), maxAttempts: 2, input });
    return { queued: true, job_id: job.id, job_type: job.job_type, track_key: trackKey, safety: { public: false, paid_provider: false } };
  }

  if (name === 'core.code.build') {
    const orgId = requireOrg(args.org_id);
    const repository = requireRepo(args.repository);
    const task = text(args.task);
    if (!task) throw Object.assign(new Error('task is required'), { status: 400 });
    const job = await enqueueJob({ orgId, jobType: 'code_patch', targetType: 'repository', targetId: repository, priority: Math.min(100, Math.max(0, Number(args.priority ?? 80))), maxAttempts: 2, input: { task, title: text(args.title, 500), allowed_paths: Array.isArray(args.allowed_paths) ? args.allowed_paths.slice(0, 100) : [] } });
    return { queued: true, job_id: job.id, job_type: job.job_type, repository, safety: { auto_merge: false, production_deploy: false, isolated_worktree: true } };
  }

  if (name === 'core.game.build') {
    const orgId = requireOrg(args.org_id);
    const brief = text(args.brief);
    if (!brief) throw Object.assign(new Error('brief is required'), { status: 400 });
    const repository = requireRepo(args.repository || 'mcclusterishere/hitmans-halo');
    const campaign = text(args.campaign || 'PRIM3', 200);
    const job = await enqueueJob({ orgId, jobType: 'game_studio_cycle', targetType: 'campaign', targetId: campaign, priority: Math.min(100, Math.max(0, Number(args.priority ?? 80))), maxAttempts: 3, input: { brief, repository, campaign, budget_cents: Math.max(0, Number(args.budget_cents || 0)), preference: text(args.preference || 'quality', 50), iteration: 1 } });
    return { queued: true, job_id: job.id, job_type: job.job_type, campaign, repository, state: 'production_queued', safety: { budget_gated: true, owner_review_gated: true, auto_merge: false, production_deploy: false } };
  }

  if (name === 'core.world.generate') {
    const orgId = requireOrg(args.org_id);
    const prompt = text(args.prompt);
    if (!prompt) throw Object.assign(new Error('prompt is required'), { status: 400 });
    const repository = requireRepo(args.repository || 'mcclusterishere/hitmans-halo');
    const campaign = text(args.campaign || 'PRIM3', 200);
    const deliverables = [
      { id: 'world-keyframe', label: 'World environment keyframe', capability: 'text-to-image', prompt_suffix: 'wide cinematic environment concept, clear traversal routes, landmarks, cover, verticality and navigable tactical composition, no text' },
      { id: 'world-module-a', label: 'World modular 3D kit A', capability: 'text-to-3d', prompt_suffix: 'single modular architectural/environment kit piece, fully textured, realistic, clean topology intent, suitable for repeated Godot placement as GLB' },
      { id: 'world-module-b', label: 'World modular 3D kit B', capability: 'text-to-3d', prompt_suffix: 'single complementary modular world prop or structure, fully textured, realistic, gameplay-readable silhouette, suitable for Godot import as GLB' }
    ];
    const job = await enqueueJob({ orgId, jobType: 'game_studio_cycle', targetType: 'world', targetId: campaign, priority: Math.min(100, Math.max(0, Number(args.priority ?? 85))), maxAttempts: 3, input: { brief: prompt, repository, campaign, budget_cents: Math.max(0, Number(args.budget_cents || 0)), preference: text(args.preference || 'quality', 50), references: Array.isArray(args.references) ? args.references.slice(0, 20) : [], deliverables, phase: 'world_generation', iteration: 1 } });
    return { queued: true, job_id: job.id, job_type: job.job_type, campaign, repository, state: 'world_generation_queued', expected_flow: ['generate concept + GLBs', 'owner review', 'isolated Godot implementation', 'build/playtest evidence'], safety: { budget_gated: true, owner_review_gated: true, auto_merge: false, production_deploy: false } };
  }

  if (name === 'core.deploy.preview') {
    if (!PREVIEW_CONFIGURED) throw Object.assign(new Error('deploy.preview is not available on this Core host'), { status: 503 });
    const orgId = requireOrg(args.org_id);
    const repository = requireRepo(args.repository);
    const ref = text(args.ref, 240);
    if (!ref) throw Object.assign(new Error('ref is required'), { status: 400 });
    const job = await enqueueJob({ orgId, jobType: 'preview_deploy', targetType: 'repository', targetId: repository, priority: Math.min(100, Math.max(0, Number(args.priority ?? 90))), maxAttempts: 2, input: { repository, ref, directory: text(args.directory || '.', 1000), output_dir: args.output_dir, ttl_hours: args.ttl_hours ?? 24 } });
    return { queued: true, job_id: job.id, job_type: job.job_type, repository, ref, production: false };
  }

  if (name.startsWith('core.ontology.')) return callOntologyTool(name, args, options);
  if (name.startsWith('core.ingest.') || name.startsWith('core.entity.') || name.startsWith('core.facts.')) {
    return callIngestionTool(name, args, options);
  }

  if (name.startsWith('core.workstream.')) return callWorkstreamTool(name, args, options);
  if (name.startsWith('core.production.')) return callProductionTool(name, args, options);

  // The dispatch front end routes into the tools above (never into
  // itself): it receives callControlTool so the gate it applies is the
  // only way a routed message reaches them.
  if (name.startsWith('core.dispatch.')) {
    return callDispatchTool(name, args, options, dispatchDependencies((tool, toolArgs, toolOptions) => {
      if (String(tool).startsWith('core.dispatch.')) throw Object.assign(new Error('dispatch cannot route into itself'), { status: 400 });
      return callControlTool(tool, toolArgs, toolOptions);
    }));
  }

  if (name.startsWith('core.meeting.')) return callMeetingTool(name, args, options);

  throw Object.assign(new Error(`Unknown control tool: ${name}`), { status: 404 });
}
