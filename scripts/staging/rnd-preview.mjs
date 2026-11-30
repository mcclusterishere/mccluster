#!/usr/bin/env node
// LOCAL PREVIEW for Control › System › Research & Development. A test fixture, never a backend.
//
// Real parts: the R&D module and stylesheet (js/control-room/rnd.js, css/control-rnd.css), the Core tools
// (core/src/tools/control.mjs → core/src/tools/rnd.mjs), and the pending SQL (workstreams v1 + R&D records v1)
// in a disposable PGlite database behind the repository's PostgREST subset (scripts/staging/production/pglite-postgrest.mjs).
// Fixture parts, labeled on the page: two identities, PREVIEW OWNER (an owner member of the house org) and
// PREVIEW MEMBER (a viewer), chosen with a header instead of a sign-in. The three documented seed records
// (docs/control-plane/rnd/seed-records.json) are loaded through core.rnd.upsert as the owner.
// Binds loopback only; everything dies with the process.
//   PGLITE_MODULE_PATH=<pinned PGlite>/dist/index.js node scripts/staging/rnd-preview.mjs   (RND_PREVIEW_PORT, default 57680)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPglite, startPostgrestShim } from './production/pglite-postgrest.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
export const ORG = 'a0000000-0000-4000-8000-000000000001';
export const OWNER = 'd0000000-0000-4000-8000-0000000000aa';
export const MEMBER = 'd0000000-0000-4000-8000-0000000000bb';
const ACTORS = { owner: { kind: 'owner', user_id: OWNER, source: 'rnd-preview' }, member: { kind: 'member', user_id: MEMBER, source: 'rnd-preview' } };

export async function startPreview({ port = 0 } = {}) {
  const db = await openPglite();
  await db.exec(`
    do $$ begin create role anon; create role authenticated; create role service_role; exception when duplicate_object then null; end $$;
    create table public.orgs(id uuid primary key, slug text not null, enabled boolean not null default true);
    create table public.org_members(org_id uuid not null references public.orgs(id) on delete cascade, profile_id uuid not null, role text not null default 'staff', added_at timestamptz not null default now(), primary key (org_id, profile_id));
    create table public.ops_objectives(id uuid primary key default gen_random_uuid(), org_id uuid not null, name text not null, status text not null default 'active');
    create table public.ops_agent_jobs(id uuid primary key default gen_random_uuid(), org_id uuid not null, job_type text not null, status text not null default 'queued');
    create schema ai_context;
    grant usage on schema ai_context to service_role;
    create table ai_context.decisions (id uuid primary key default gen_random_uuid(), org_id uuid not null, title text not null, decision text not null,
      rationale_summary text, risk_class text not null default 'low', status text not null default 'proposed', proposed_by text, approved_by uuid,
      approved_at timestamptz, source_conversation_id uuid, source_message_ids uuid[] not null default '{}'::uuid[], supersedes_id uuid,
      metadata jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
    insert into public.orgs(id, slug) values ('${ORG}', 'mccluster');
    insert into public.org_members(org_id, profile_id, role) values ('${ORG}', '${OWNER}', 'owner'), ('${ORG}', '${MEMBER}', 'viewer');
  `);
  await db.exec(read('supabase/migrations/20261124164529_ai_context_workstreams_v1.sql'));
  await db.exec(read('supabase/pending/ai_context_rnd_records_v1.sql'));

  const apiKey = 'rnd-preview-service-key';
  const shim = await startPostgrestShim({ db, apiKey });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rnd-preview-'));
  process.env.SUPABASE_URL = shim.url;
  process.env.SUPABASE_SECRET_KEY = apiKey;
  process.env.MCCLUSTER_DEPLOY_MANIFEST = path.join(tmp, 'deploy.json');
  process.env.MCCLUSTER_CATALOG_PATH = path.join(tmp, 'catalog.json');
  fs.writeFileSync(process.env.MCCLUSTER_DEPLOY_MANIFEST, JSON.stringify({ commit_sha: '0'.repeat(40) }));
  fs.writeFileSync(process.env.MCCLUSTER_CATALOG_PATH, JSON.stringify({ catalogVersion: 'preview', capabilities: [], bindings: [] }));
  const { callControlTool } = await import('../../core/src/tools/control.mjs');

  for (const record of JSON.parse(read('docs/control-plane/rnd/seed-records.json')).records) {
    await callControlTool('core.rnd.upsert', { org_id: ORG, record }, { actor: ACTORS.owner });
  }

  const files = { '/css/control-room-v2.css': 'text/css', '/css/control-rnd.css': 'text/css', '/js/control-room/rnd.js': 'text/javascript' };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://preview.invalid');
    const send = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-mccluster-fixture': 'rnd-preview' }); res.end(body); };
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return send(200, 'text/html; charset=utf-8', PAGE);
      if (req.method === 'GET' && files[url.pathname]) return send(200, files[url.pathname], read(url.pathname.slice(1)));
      if (req.method === 'POST' && url.pathname === '/v1/core/mcp') {
        let body = ''; for await (const chunk of req) body += chunk;
        const rpc = JSON.parse(body || '{}');
        const actor = ACTORS[req.headers['x-preview-as']] || null;
        try {
          const result = await callControlTool(rpc.params?.name, rpc.params?.arguments || {}, { actor });
          return send(200, 'application/json', JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: JSON.stringify(result) }] } }));
        } catch (error) {
          return send(200, 'application/json', JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { isError: true, status: error.status || 500,
            content: [{ type: 'text', text: `${error.status || 500} ${error.code || 'ERROR'}: ${error.message}` }] } }));
        }
      }
      return send(404, 'text/plain', 'Not in this preview.');
    } catch (error) { return send(500, 'text/plain', 'Preview error.'); }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}`, close: async () => { server.close(); await shim.close?.(); } };
}

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>R&amp;D · local preview</title>
<link rel="stylesheet" href="/css/control-room-v2.css"><link rel="stylesheet" href="/css/control-rnd.css">
<style>body{margin:0;background:#0b0b0c;color:#f2efe9;font:16px/1.5 system-ui,sans-serif}main{max-width:1200px;margin:0 auto;padding:16px}
.fx{display:inline-block;background:#e8c877;color:#111;border-radius:99px;padding:3px 10px;font-size:12px;font-weight:700}
.who{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}.who button{min-height:44px}
.probe{font-size:13px;opacity:.85}</style>
<main><span class="fx">LOCAL PREVIEW · fixture identities · disposable database</span>
<p class="cr-muted">Control › System › Research &amp; Development. Real module, real Core tools, real pending SQL in PGlite.</p>
<div class="who" role="group" aria-label="Preview identity"><span>Signed in as:</span>
<button class="cr-btn" data-as="owner" id="asOwner">Preview owner</button><button class="cr-btn" data-as="member" id="asMember">Preview member</button>
<strong id="who"></strong></div>
<p class="probe" id="probe" aria-live="polite"></p>
<div id="crSurface"></div></main>
<script src="/js/control-room/rnd.js"></script>
<script>
(function(){
  var as = localStorage.getItem('rndPreviewAs') || 'owner';
  function callCoreTool(name, args){
    return fetch('/v1/core/mcp',{method:'POST',headers:{'content-type':'application/json','x-preview-as':as},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:name,arguments:args}})})
      .then(function(r){return r.json();}).then(function(rpc){var res=rpc.result||{};var text=res.content&&res.content[0]&&res.content[0].text;
        if(res.isError){var e=new Error(text);e.status=res.status;throw e;} return JSON.parse(text);});
  }
  document.getElementById('who').textContent = as === 'owner' ? 'PREVIEW OWNER (fixture)' : 'PREVIEW MEMBER (fixture)';
  document.querySelectorAll('[data-as]').forEach(function(b){b.setAttribute('aria-pressed', String(b.dataset.as===as)); b.onclick=function(){localStorage.setItem('rndPreviewAs',b.dataset.as);location.reload();};});
  document.getElementById('crSurface').innerHTML = window.CR.rnd.render();
  window.CR.rnd.bind(document.getElementById('crSurface'), {callCoreTool:callCoreTool, orgId:'${ORG}', owner: as==='owner'});
  if (as !== 'owner') callCoreTool('core.rnd.list',{org_id:'${ORG}'}).then(function(){document.getElementById('probe').textContent='Server check: UNEXPECTED — Core answered a member.';})
    .catch(function(e){document.getElementById('probe').textContent='Server check as member: '+e.message;});
})();
</script></html>`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const preview = await startPreview({ port: Number(process.env.RND_PREVIEW_PORT || 57680) });
  console.log(JSON.stringify({ event: 'rnd_preview_ready', url: preview.url, fixture: true }));
}
