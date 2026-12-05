/* Canonical operator navigation contract:
   one admin shell, native Control views, compatibility redirects only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT=join(dirname(fileURLToPath(import.meta.url)),'..','..');
const read=(p)=>readFile(join(ROOT,p),'utf8');
const fileOf=(href)=>String(href).split(/[?#]/)[0];

async function registry(){
  const [nav,src]=await Promise.all([read('js/control-room/nav.js'),read('js/control-registry.js')]);
  const scope={window:{}};
  new Function('window',nav.replace('typeof window === "undefined" ? globalThis : window','window'))(scope.window);
  new Function('window',src)(scope.window);
  return scope.window.MCC_SURFACES;
}

test('the operator registry has one physical admin destination',async()=>{
  const R=await registry();
  assert.ok(R.all.length>=15,'Control must expose enough destinations to replace the old room directory');
  for(const s of R.all){
    assert.equal(fileOf(s.href),'control.html',s.label+' escaped the canonical Control shell');
    assert.equal(s.state,'live');
  }
});

test('Control is nine apps from one NAV definition, and the old views are derived from it',async()=>{
  const [html,js,nav]=await Promise.all([read('control.html'),read('js/control-room-v2.js'),read('js/control-room/nav.js')]);
  const scope={window:{}};
  new Function('window',nav.replace('typeof window === "undefined" ? globalThis : window','window'))(scope.window);
  const N=scope.window.CR.nav;
  assert.deepEqual(N.NAV.map(s=>s.id),['home','people','sell','music','create','compute','insights','uprise','system']);
  /* one nav element in the page, drawn from NAV; no hand-written rail or bottom bar */
  assert.match(html,/<nav class="cr-sections" id="crSections"/);
  assert.doesNotMatch(html,/data-surface=|class="cr-rail|class="cr-bottom/);
  assert.ok(html.indexOf('js/control-room/nav.js')<html.indexOf('js/control-room-v2.js'));
  /* the old view lists are derived from NAV, not typed a second time */
  assert.match(js,/var WORK_VIEWS = rendererViews\("work"\)/);
  assert.match(js,/var CREATE_VIEWS = rendererViews\("create"\)/);
  assert.match(js,/var SYSTEM_VIEWS = rendererViews\("system"\)/);
  assert.doesNotMatch(js,/var SURFACES = \[/);
});

test('the old admin room iframe strategy is dead',async()=>{
  const [html,js]=await Promise.all([read('control.html'),read('js/control-room-v2.js')]);
  assert.doesNotMatch(js,/<iframe|renderEmbeddedTool|embeddedWork|embeddedCreate|control_embed=1/);
  assert.doesNotMatch(html,/control_embed=1/);
  assert.match(js,/window\.CR\.workTools\.render/);
  assert.match(js,/window\.CR\.musicOps\.render/);
  assert.match(js,/window\.CR\.analytics\.mount/);
  assert.match(js,/window\.CR\.socialCompose\.render/);
});

test('former owner rooms are compatibility URLs that return to Control',async()=>{
  const expected={
    'inbox.html':'#people:inbox:conversations',
    'crm.html':'#people:deals:pipeline',
    'desk.html':'#people:outreach',
    'admin.html':'#sell:store:operations',
    'management.html':'#create:publish:channels',
    'music-admin.html':'#sell:music:catalog',
    'vault.html':'#sell:music:catalog',
    'lanes.html':'#sell:music:catalog',
    'studio.html':'#create:projects:projects',
    'insights.html':'#insights:overview'
  };
  for(const [page,target] of Object.entries(expected)){
    const html=await read(page);
    assert.match(html,/js\/control-compat\.js/,page+' no longer returns to Control');
    assert.ok(html.includes('data-control-target="'+target+'"'),page+' routes to the wrong Control view');
    /* a stub is a stub: no dead room body, no scripts but the redirect */
    assert.doesNotMatch(html,/<main|js\/backend\.js|js\/office\.js|control-palette|ops-polish/,page+' still carries a retired room body');
    assert.ok(html.split('\n').length<30,page+' is not a minimal stub');
    if(page==='insights.html'){
      assert.doesNotMatch(html,/url=analytics\.html|location\.replace\("analytics\.html|href="analytics\.html/,'Insights carries a competing redirect away from Control');
      assert.match(html,/url=control\.html#insights:overview/);
      assert.match(html,/location\.replace\("control\.html#insights:overview"\)/);
    }
  }
  const compat=await read('js/control-compat.js');
  assert.match(compat,/location\.replace\("control\.html"\+target\)/);
  assert.doesNotMatch(compat,/control_embed|iframe|control-embed/);
});

test('customer dashboards remain usable but operators are routed into Control',async()=>{
  const analytics=await read('analytics.html');
  const consoleHtml=await read('console.html');
  for(const html of [analytics,consoleHtml]){
    assert.doesNotMatch(html,/js\/control-compat\.js/,'customer dashboard must not be unconditionally retired');
    assert.match(html,/js\/owner-control-redirect\.js/,'operators should not get a second admin desk');
  }
  assert.ok(analytics.includes('data-control-target="#analytics"'));
  assert.ok(consoleHtml.includes('data-control-target="#work:clients"'));
  const redirect=await read('js/owner-control-redirect.js');
  assert.match(redirect,/api\.mccluster\.org\/v1\/status/);
});

test('the old six-room office strip is deleted at the source',async()=>{
  /* js/office.js only served the retired room bodies; it is gone with them */
  await assert.rejects(read('js/office.js'));
});

test('mobile Control navigation stays five primary destinations',async()=>{
  const [nav,js]=await Promise.all([read('js/control-room/nav.js'),read('js/control-room-v2.js')]);
  const scope={window:{}};
  new Function('window',nav.replace('typeof window === "undefined" ? globalThis : window','window'))(scope.window);
  const N=scope.window.CR.nav;
  /* four phone sections plus More: the bar never becomes a room directory */
  assert.deepEqual(N.phoneSections().map(s=>s.id),['home','people','sell','create']);
  assert.deepEqual(N.moreSections().map(s=>s.id),['music','compute','insights','uprise','system']);
  assert.match(js,/id="crMore" aria-haspopup="dialog"/);
});

test('house-owner account entry opens Control, not the retired Studio door',async()=>{
  const html=await read('account.html');
  assert.match(html,/location\.replace\("control\.html#home"\)/);
  assert.doesNotMatch(html,/location\.replace\("studio\.html"\)/);
});

test('operator search resolves concepts to logical Control views',async()=>{
  const R=await registry();
  const cases=[
    ['leads','#people:deals:pipeline'],
    ['unsubscribe','#people:outreach'],
    ['orders','#sell:orders:all'],
    ['back office','#sell:store:operations'],
    ['instagram','#create:publish:instagram'],
    ['isrc','#sell:music:catalog'],
    ['distribution','#sell:music:catalog'],
    ['forensics','#insights:health'],
    ['traffic','#insights:overview'],
    ['desk bot','#people:inbox:ai-reply']
  ];
  for(const [q,hash] of cases){
    const top=R.search(q)[0];
    assert.ok(top,'"'+q+'" found nothing');
    assert.ok(top.href.endsWith(hash),'"'+q+'" landed on '+top.href+' instead of '+hash);
  }
});



test('Analytics never degrades into an empty Control surface',async()=>{
  const js=await read('js/control-room-v2.js');
  assert.match(js,/Analytics unavailable/);
  assert.match(js,/Analytics failed to start/);
  assert.match(js,/var analyticsHost = \$\("crAnalyticsMount"\)/);
  assert.match(js,/try \{[\s\S]*window\.CR\.analytics\.mount\(analyticsHost\);[\s\S]*catch \(analyticsErr\)/);
});

test('native modules are loaded before the Control shell starts',async()=>{
  const html=await read('control.html');
  const shellAt=html.indexOf('js/control-room-v2.js');
  for(const path of [
    'js/control-room/work-tools.js',
    'js/control-room/work-records.js',
    'js/control-room/social-compose.js',
    'js/control-room/music-ops.js',
    'js/control-room/analytics.js'
  ]){
    const at=html.indexOf(path);
    assert.ok(at>=0&&at<shellAt,path+' must load before control-room-v2.js');
  }
  assert.match(html,/css\/control-admin\.css/);
  assert.match(html,/css\/control-analytics\.css/);
});


test('review regressions stay fixed in native Control tools',async()=>{
  const [social,music,css]=await Promise.all([
    read('js/control-room/social-compose.js'),
    read('js/control-room/music-ops.js'),
    read('css/control-analytics.css')
  ]);
  assert.match(social,/var rows=\[\],succeeded=false/);
  assert.match(social,/if\(succeeded\)S\.draft=""/);
  assert.match(music,/var ai=a\.ai&&typeof a\.ai==="object"\?a\.ai:\{\}/);
  assert.doesNotMatch(music,/a\.ai_json/);
  assert.match(css,/\.cra-axis\{fill:var\(--cr-faint\);font-size:20px\}/);
  /* the panel beside the 60/40 globe steps up by its own width (container query), same 54rem step */
  assert.match(css,/@container cra \(min-width:54rem\)[\s\S]*\.cra-axis\{font-size:10px\}/);
  /* Reach vs repeat is drawn at the card's pixel width (a 720-wide drawing
     shrunk to a phone lost its numbers), so its text sizes are real sizes. */
  assert.match(css,/\.cra-reach__tick\{[^}]*font-size:11px/);
  assert.doesNotMatch(css,/\.cra-scatter__/);
});


test('Home public record reads the canonical SEO authority files and exposes operator links',async()=>{
  const js=await read('js/control-room-v2.js');
  assert.match(js,/function loadPublicRecord\(\)/);
  for(const path of [
    'data/seo/entity-graph.json',
    'data/seo/evidence-ledger.json',
    'data/seo/sitemap-pages.json'
  ]){
    assert.ok(js.includes(path),path+' is not wired into the public record source');
  }
  assert.match(js,/<details class="cro-details">[\s\S]*?renderPublicRecord\(\)/);
  assert.match(js,/verification_status === "verified" && item\.publish === true/);
  for(const href of [
    'newsroom.html',
    'engineering/recruiter-role-map.html',
    'sitemap.xml',
    'https://search.google.com/search-console',
    'https://www.bing.com/webmasters/'
  ]){
    assert.ok(js.includes(href),href+' is missing from the Public record panel');
  }
});

test('Work records are created through the Worker, not the legacy CRM', async()=>{
  const [shell,mod,worker,entry,sql]=await Promise.all([
    read('js/control-room-v2.js'),
    read('js/control-room/work-records.js'),
    read('workers/mccluster/src/work.js'),
    read('workers/mccluster/src/entry.js'),
    read('supabase/migrations/20261005044012_control_work_records_v1.sql')
  ]);
  /* + New opens the native form; nothing points at crm.html to create. */
  assert.match(shell,/action === "new-work"\) \{[\s\S]*window\.CR\.work\.openForm\(state\.workView\)/);
  assert.doesNotMatch(shell,/Open the legacy CRM creator/);
  assert.doesNotMatch(shell,/There is no canonical write route for creating a lead/);
  for (const kind of ['companies','tasks','orders','bookings']) assert.match(shell,new RegExp('window\\.CR\\.work\\.section\\((?:"'+kind+'"|view === "orders")'), kind);
  /* the module writes only through /v1/work and never through PostgREST */
  assert.match(mod,/"\/v1\/work\/"\+kind/);
  assert.match(mod,/"\/v1\/work\/leads"/);
  assert.doesNotMatch(mod,/rest\/v1|supa\(/);
  assert.match(mod,/work_not_provisioned/);
  /* the Worker wires the prefix and the tables refuse the browser */
  assert.match(entry,/path\.startsWith\('\/v1\/work\/'\)/);
  assert.match(worker,/requireMembership/);
  assert.match(worker,/recordAudit/);
  assert.match(sql,/revoke all on public\.%I from anon, authenticated/);
  assert.match(sql,/enable row level security/);
  assert.match(sql,/revoke insert, update, delete, truncate, references, trigger[\s\S]*public\.out_companies from anon, authenticated/);
  assert.match(sql,/revoke update on table public\.leads from authenticated/);
  assert.match(sql,/grant update \(status\) on table public\.leads to authenticated/);
});


test('Control can approve or reject proposed AI decisions', async()=>{
  const [control,edge,worker]=await Promise.all([
    read('js/control-room-v2.js'),
    read('supabase/functions/context-decision/index.ts'),
    read('workers/mccluster/src/ai/router.js')
  ]);
  assert.match(control,/data-action="decision-status"/);
  assert.match(control,/data-status="approved"/);
  assert.match(control,/data-status="rejected"/);
  assert.match(control,/\/v1\/ai\/decisions\/.*\/status/);
  assert.doesNotMatch(control,/No approve or reject route exists/);
  assert.match(worker,/decisionStatusMatch/);
  assert.match(worker,/callContextFunction\(request, env, 'context-decision', payload, 'PATCH'\)/);
  assert.match(edge,/\['POST', 'GET', 'PATCH'\]/);
  assert.match(edge,/where id = \$\{decisionId\}::uuid[\s\S]*and status = 'proposed'/);
  assert.match(edge,/approved_by = \$\{userId\}::uuid/);
  assert.match(edge,/approved_at = now\(\)/);
  assert.match(edge,/decision is no longer proposed or does not belong to this organization/);
});


test('System Resources owns the aggregate media allowance', async()=>{
  const [ui,entry,router,migration]=await Promise.all([
    read('js/control-room-v2.js'),
    read('workers/mccluster/src/entry.js'),
    read('workers/mccluster/src/media/router.js'),
    read('supabase/migrations/20261005063836_control_media_monthly_budget_v1.sql')
  ]);
  assert.match(ui,/\/v1\/media\/usage\?org_id=/);
  assert.match(ui,/\/v1\/media\/budget\?org_id=/);
  assert.match(ui,/data-action="save-media-budget"/);
  assert.match(ui,/Enforce monthly cap/);
  assert.match(entry,/path === '\/v1\/media\/budget'/);
  assert.match(router,/Organization owner access is required to manage the media allowance/);
  assert.match(router,/media_budget\.updated/);
  assert.match(migration,/create table if not exists public\.org_media_budgets/);
  assert.match(migration,/Organization monthly media allowance exceeded/);
});


test('Create Schedule exposes real publish retry and safe cancellation', async()=>{
  const [control,social]=await Promise.all([
    read('js/control-room-v2.js'),
    read('workers/mccluster/src/social/router.js')
  ]);
  assert.match(control,/data-action="retry-publish"/);
  assert.match(control,/data-action="cancel-publish"/);
  assert.match(control,/"\/v1\/social\/publish\/" \+ encodeURIComponent\(publishJobId\) \+ "\/" \+ publishAction/);
  assert.match(control,/publishAction = action === "retry-publish" \? "retry" : "cancel"/);
  assert.match(control,/canCancel = \["draft", "queued"\]/);
  assert.match(control,/canRetry = p\.state === "failed"/);
  assert.match(social,/retryPublishJob/);
  assert.match(social,/state=eq\.failed/);
  assert.match(social,/external_media_id=is\.null/);
  assert.match(social,/creation container \(error\|expired\)/);
  assert.match(social,/event: 'social_publish\.retried'/);
  assert.match(social,/event: to === 'queued' \? 'social_publish\.approved' : 'social_publish\.cancelled'/);
});


test('System Observability reads retained org-scoped request traces', async()=>{
  const [control,entry,obs,migration,http]=await Promise.all([
    read('js/control-room-v2.js'),
    read('workers/mccluster/src/entry.js'),
    read('workers/mccluster/src/lib/observability.js'),
    read('supabase/migrations/20261005071308_control_observability_events_v1.sql'),
    read('workers/mccluster/src/lib/http.js')
  ]);
  assert.match(control,/"\/v1\/observability\/events\?" \+ q/);
  assert.match(control,/var q = "org_id=" \+ encodeURIComponent\(state\.org\.id\)/);
  assert.match(control,/x-mccluster-org-id/);
  assert.match(control,/x-mccluster-trace-id/);
  assert.match(control,/data-action="load-observability"/);
  assert.match(control,/inspect-observation/);
  assert.doesNotMatch(control,/McCluster has no log or trace pipeline/);
  assert.match(entry,/observeControlRequest/);
  assert.match(entry,/path === '\/v1\/observability\/events'/);
  assert.match(entry,/membership\.role !== 'owner'/);
  assert.match(obs,/verifiedActor/);
  assert.match(obs,/membership_unverified/);
  assert.doesNotMatch(obs,/request\.text\(|request\.json\(/);
  assert.match(migration,/force row level security/);
  assert.match(migration,/revoke all on table public\.control_observability_events from authenticated/);
  assert.match(http,/x-mccluster-org-id/);
  assert.match(http,/access-control-expose-headers.*x-mccluster-trace-id/);
});

test('System Observability drills into traces and records, and failures link into them', async()=>{
  const [control,css]=await Promise.all([read('js/control-room-v2.js'),read('css/control-room-v2.css')]);
  /* trace and record drilldown share one owner-gated read */
  assert.match(control,/function openTrace\(target, title\)/);
  assert.match(control,/\{ trace_id: target\.trace_id \} : \{ resource_type: target\.resource_type, resource_id: target\.resource_id \}/);
  assert.match(control,/action === "observe-trace"\) openTrace\(\{ trace_id:/);
  assert.match(control,/action === "observe-resource"\) openTrace\(\{ resource_type:/);
  /* every failure source in the ledger opens its events */
  assert.match(control,/traceButton\(\{ trace_id: \(j\.input && j\.input\.trace_id\) \|\| j\.id \}, "Open job trace"\)/);
  assert.match(control,/traceButton\(\{ resource_type: "media_job", resource_id: j\.id \}\)/);
  assert.match(control,/traceButton\(\{ resource_type: "social_publish_job", resource_id: p\.id \}\)/);
  /* ledger rows were clickable and did nothing; they now open an inspector with their trace */
  assert.match(control,/action === "inspect-audit"\) inspectAudit\(/);
  assert.match(control,/a\.detail && a\.detail\.trace && a\.detail\.trace\.trace_id/);
  /* the tail pages with the server cursor instead of a fixed window */
  assert.match(control,/data\.next_cursor/);
  assert.match(control,/data-action="observability-older"/);
  /* filters are mobile-first and inputs never trigger iOS zoom */
  assert.match(css,/\.cr-observe-filters\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css,/\.cr-observe-filters \.cr-input\{grid-column:1\/-1;font-size:max\(16px,1em\)\}/);
  assert.doesNotMatch(css,/\.cr-observe-filters\{[^}]*\b1fr\b(?!\))/);
  /* rows render every event kind: requests by route, everything else by name */
  const fn=control.match(/function obsLabel\(e\) \{[\s\S]*?\n  \}\n/);
  const obsLabel=new Function(fn[0]+'return obsLabel;')();
  assert.equal(obsLabel({event_kind:'request',method:'POST',route:'/v1/work/tasks'}),'POST /v1/work/tasks');
  assert.equal(obsLabel({event_kind:'domain',event_name:'work.task.create',route:'/v1/work/tasks'}),'work.task.create');
  assert.equal(obsLabel({event_kind:'job',event_name:'core.job.resident_ai_turn.completed',route:'core:job:resident_ai_turn'}),'core.job.resident_ai_turn.completed');
});


test('AI replies show what the resident turn checked on the web', async()=>{
  const js=await read('js/control-room-v2.js');
  const src=js.match(/function aiResearchHtml\(message\) \{[\s\S]*?\n  \}\n/);
  assert.ok(src,'aiResearchHtml is missing');
  const esc=(v)=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const render=new Function('esc','ago',src[0]+'return aiResearchHtml;')(esc,()=>'2 min ago');
  assert.equal(render({metadata:{}}),'');
  assert.equal(render({metadata:{current_research:{attempted:false}}}),'');
  const grounded=render({metadata:{current_research:{attempted:true,ok:true,fetched_at:'2026-10-05T14:02:00Z',sources:[
    {title:'Budget <vote>',url:'https://ctmirror.example/budget'},
    {title:'bad',url:'javascript:alert(1)'}
  ]}}});
  assert.match(grounded,/Checked the web · 1 source · 2 min ago/);
  assert.match(grounded,/href="https:\/\/ctmirror\.example\/budget" target="_blank" rel="noopener noreferrer">Budget &lt;vote&gt;</);
  assert.doesNotMatch(grounded,/javascript:/);
  assert.match(render({metadata:{current_research:{attempted:true,ok:false,sources:[]}}}),/Web check failed · answer may be out of date/);
  assert.match(render({metadata:{current_research:{attempted:true,ok:true,sources:[]}}}),/no results · answer may be out of date/);
  assert.match(js,/\(mine \? ['"]{2} : (?:aiErrorHtml\(message\) \+ )?aiResearchHtml\(message\)/,'assistant messages render their research line');
});

test('Work carries the post-sale graph as stored records, with honest payment verification', async()=>{
  const [shell,mod,navSrc,css]=await Promise.all([
    read('js/control-room-v2.js'),
    read('js/control-room/work-records.js'),
    read('js/control-room/nav.js'),
    read('css/control-admin.css')
  ]);
  for (const kind of ['relationships','projects','deliverables','payments','renewals']) {
    assert.match(shell,new RegExp('    '+kind+': "'),kind+' has a view note');
    assert.match(navSrc,new RegExp('"#work:'+kind+'"'),kind+' is in NAV, so in the command palette');
    assert.match(mod,new RegExp('"'+kind+'"'),kind+' is a Work kind');
  }
  /* each post-sale view is a stored-record section, not a derived lead lane */
  assert.match(shell,/if \(POST_SALE_NOTES\[view\]\) \{[\s\S]*window\.CR\.work\.section\(view\)/);
  /* the browser never claims a provider verified a payment */
  assert.doesNotMatch(mod,/o\.verification|verification:/);
  assert.match(mod,/owner recorded/);
  assert.match(mod,/provider verified/);
  /* history is read through the Worker, scoped to the workspace */
  assert.match(mod,/"\/v1\/work\/history\?org_id="\+encodeURIComponent\(o\)/);
  /* contacts come from the read-only out_contacts route, never PostgREST */
  assert.match(mod,/contacts:\[\]/);
  assert.doesNotMatch(mod,/rest\/v1|supa\(/);
  /* inline selects in Work tables never trigger iOS zoom; KPIs are mobile-first */
  assert.match(css,/\.cr-data-table select\{max-width:100%;font-size:max\(16px,1em\)\}/);
  assert.match(css,/\.cro-kpis\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  /* a refused inline change is rolled back and said out loud */
  assert.match(mod,/row\[field\]=prev;W\.msg=LABEL\[kind\]\+" not changed: "/);
});

test('Control operates one chosen workspace and pins its reads and writes to it', async()=>{
  const [js,html,css]=await Promise.all([read('js/control-room-v2.js'),read('control.html'),read('css/control-room-v2.css')]);
  /* the switcher exists, hides with one workspace, and never triggers iOS zoom */
  assert.match(html,/<label class="cr-org" id="crOrgWrap" hidden>[\s\S]*<select class="cr-org__select" id="crOrgSelect" aria-label="Workspace">/);
  assert.match(css,/\.cr-org__select\{[^}]*font-size:max\(16px,1em\)/);
  assert.match(js,/if \(list\.length < 2\) \{ wrap\.hidden = true; return; \}/);
  /* a remembered choice is honoured only when it is one of the caller's enabled memberships */
  assert.match(js,/if \(wanted && list\[i\]\.org_id === wanted && list\[i\]\.enabled\) \{ chosen = list\[i\]; break; \}/);
  assert.match(js,/var known = \(state\.workspaces \|\| \[\]\)\.some\(function \(w\) \{ return w\.org_id === orgId && w\.enabled; \}\);/);
  /* switching reloads so no module carries another tenant's cached rows */
  assert.match(js,/url\.searchParams\.set\("org", orgId\);\s*location\.assign\(url\.toString\(\)\);/);
  /* reads that used to ignore the workspace now name it */
  assert.match(js,/request\("\/v1\/social\/accounts\?org_id=" \+ encodeURIComponent\(state\.org\.id\)\)/);
  /* the shell load passes its authority AbortSignal (audit A1); the workspace pin is what this guards */
  assert.match(js,/request\("\/v1\/ai\/decisions\?limit=25&org_id=" \+ encodeURIComponent\(org\.id\)(?:, \{ signal: signal \})?\)/);
  assert.match(js,/"\/v1\/ai\/decisions\/" \+ encodeURIComponent\(decisionId\) \+ "\/status" \+ \(state\.org && state\.org\.id \? "\?org_id="/);
  /* the creative reads also pass the load's AbortSignal (A1 close-out); the workspace scope is what this guards */
  assert.match(js,/supa\("media_assets\?select=\*&order=created_at\.desc&limit=150" \+ scope(?:, opts)?\)/);
  assert.match(js,/supa\("media_jobs\?select=\*&order=created_at\.desc&limit=120" \+ scope(?:, opts)?\)/);
  assert.match(js,/supa\("ops_agent_jobs\?select=\*&org_id=eq\." \+ encodeURIComponent\(org\.id\)/);

  /* leads: the house sees its pre-tenancy null-org leads, a client workspace only its own */
  const fn=js.match(/function leadQueryPath\(limit, offset\) \{[\s\S]*?\n  \}\n/)[0];
  const house=js.match(/function isHouseWorkspace\(org\) \{[^\n]*\}/)[0];
  const build=(org,search)=>new Function('state','LEAD_SEARCH_COLUMNS',house+fn+'return leadQueryPath(200,0);')(
    {org,search,pipelineStage:'all'},['name','email']);
  const H={id:'h1',slug:'mccluster',kind:'studio'}, C={id:'c1',slug:'esmer',kind:'client'};
  assert.match(build(H,''),/and=\(or\(org_id\.eq\.h1,org_id\.is\.null\)\)/);
  assert.match(build(C,''),/and=\(org_id\.eq\.c1\)/);
  assert.doesNotMatch(build(C,''),/is\.null/);
  assert.match(build(C,'sam'),/and=\(org_id\.eq\.c1,or\(name\.ilike\.\*sam\*,email\.ilike\.\*sam\*\)\)/);
  assert.doesNotMatch(build(C,'sam'),/&or=/,'search no longer escapes the org filter as a top-level or');
});

test('Home surfaces retained errors from the owner-gated event stream', async()=>{
  const js=await read('js/control-room-v2.js');
  assert.match(js,/observabilityQuery\(\{ level: "error", limit: 50, since:/);
  assert.match(js,/if \(state\.recentErrors && state\.recentErrors\.count\)/);
  assert.match(js,/action === "observe-errors"\) \{ state\.observabilityFilters\.level = "error";/);
  /* a refused read (non-owner) shows nothing rather than a false alarm */
  assert.match(js,/if \(!result\.ok\) return;\s*var events = pickRows\(result, "events"\);/);
});

test('Funding Intelligence is a native owner-gated Control workspace',async()=>{
  const [html,core,ui,worker]=await Promise.all([
    read('control.html'),read('js/control-room-v2.js'),
    read('js/control-room/funding-intelligence.js'),
    read('workers/mccluster/src/index.js')
  ]);
  assert.match(core,/window\.CR\.fundingIntelligence\.render/);
  assert.match(html,/js\/control-room\/funding-intelligence\.js/);
  assert.match(ui,/\/v1\/control\/funding\/catalog/);
  assert.match(worker,/await requireHouseOwner\(request, env\);[\s\S]*handleFundingIntelligence/);
});
