/* The one Control Room navigation definition (js/control-room/nav.js).
   NAV must cover every view the old seven-surface Control had (no orphaned
   route), every renderer it names must exist, and the sidebar, phone bar,
   palette, registry and owner bar must all read it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import '../../js/control-room/nav.js';
const N=globalThis.CR.nav;
const read=path=>readFile(new URL('../../'+path,import.meta.url),'utf8');

/* The old IA, frozen here as history: 7 surfaces / 33 views. */
const OLD={
  work:['inbox','desk-bot','pipeline','people','companies','relationships','clients','tasks','bookings','orders','projects','deliverables','payments','renewals','outreach','operations'],
  create:['projects','front-page','library','schedule','channels','instagram','music','clipping','action-network','funding','song-test','build'],
  system:['command','overview','workload','observability','resources']
};
const OLD_BARE=['home','ai','analytics','apps'];
const COMPAT={'inbox.html':'#work:inbox','crm.html':'#work:pipeline','desk.html':'#work:outreach','admin.html':'#work:operations','management.html':'#create:channels','music-admin.html':'#create:music','vault.html':'#create:music','lanes.html':'#create:music','studio.html':'#create:projects','insights.html':'#analytics'};

test('six sections; four on the phone bar, the rest behind More',()=>{
  assert.deepEqual(N.NAV.map(s=>s.id),['home','people','sell','create','insights','system']);
  assert.deepEqual(N.phoneSections().map(s=>s.id),['home','people','sell','create']);
  for(const s of N.NAV){assert.ok(s.label&&s.icon&&N.ICONS[s.icon],s.id+' needs a label and a drawn icon');assert.ok(s.items.length,s.id+' has no items');}
});

test('every route is unique, canonical, and resolves to itself',()=>{
  const routes=N.leaves().map(l=>l.leaf.route);
  assert.equal(new Set(routes).size,routes.length);
  for(const l of N.leaves()){
    assert.match(l.leaf.route,/^#[a-z]+:[a-z-]+(:[a-z-]+)?$/);
    const r=N.resolve(l.leaf.route);assert.equal(r.entry.leaf.route,l.leaf.route);assert.equal(r.legacy,false);
  }
});

test('no orphaned route: every old view id and bare surface is claimed by exactly one leaf',()=>{
  const claims={};
  for(const l of N.leaves())for(const w of l.leaf.was.filter(x=>x.startsWith('#'))){assert.ok(!claims[w],w+' is claimed twice');claims[w]=l.leaf.route;}
  for(const [surface,views] of Object.entries(OLD))for(const v of views){
    const old='#'+surface+':'+v;
    assert.ok(claims[old],old+' has no new home in NAV');
    const r=N.resolve(old);assert.equal(r.entry.leaf.route,claims[old],old);
  }
  for(const b of OLD_BARE){assert.ok(claims['#'+b],'#'+b+' has no new home');assert.equal(N.resolve('#'+b).entry.leaf.route,claims['#'+b]);}
  assert.equal(Object.values(OLD).flat().length+OLD_BARE.length,37,'the frozen old IA is complete');
});

test('the old routers\' aliases and the compat pages\' old targets still land',()=>{
  for(const [surface,map] of Object.entries(N.legacyAliases))for(const [alias,view] of Object.entries(map)){
    assert.equal(N.resolve('#'+surface+':'+alias).entry.leaf.route,N.resolve('#'+surface+':'+view).entry.leaf.route,'#'+surface+':'+alias);
  }
  for(const [page,old] of Object.entries(COMPAT)){const r=N.resolve(old).entry;assert.ok(r.leaf.was.includes(old),page+' target '+old+' lost its home');}
  assert.equal(N.resolve('#work').entry.leaf.route,'#people:inbox:conversations');
  assert.equal(N.resolve('#work:nonsense').entry.leaf.route,'#people:inbox:conversations');
  assert.equal(N.resolve('#create:nonsense').entry.leaf.route,'#create:projects:projects');
  assert.equal(N.resolve('#system').entry.leaf.route,'#system:overview');
  assert.equal(N.resolve('#nowhere').entry.leaf.route,'#home:today');
  assert.equal(N.resolve('').entry.leaf.route,'#home:today');
});

test('every renderer a leaf names exists in the Control shell',async()=>{
  const js=await read('js/control-room-v2.js');
  const deckSrc=await read('js/control-room/analytics-deck.js');
  const deck=[...deckSrc.match(/var sections=\[(.*?)\];/)[1].matchAll(/\['([a-z]+)','/g)].map(m=>m[1]);
  const work=js.slice(js.indexOf('function renderWorkView(view)'),js.indexOf('var POST_SALE_NOTES'));
  const postSale=js.slice(js.indexOf('var POST_SALE_NOTES'),js.indexOf('function projectById'));
  const create=js.slice(js.indexOf('function renderCreate()'),js.indexOf('function renderChannels()'));
  const system=js.slice(js.indexOf('function renderSystem()'),js.indexOf('function appCard('));
  const leafBody=js.slice(js.indexOf('function leafBody(entry)'),js.indexOf('function renderLeaf()'));
  for(const l of N.leaves()){
    const r=l.leaf.renderer;assert.ok(r,l.leaf.route+' names no renderer');
    const [kind,view]=r.split('.');
    if(kind==='work')assert.ok(work.includes('"'+view+'"')||postSale.includes('    '+view+': "')||['orders','bookings'].includes(view),r);
    else if(kind==='create')assert.ok(create.includes('state.createView === "'+view+'"')||view==='schedule',r);
    else if(kind==='system')assert.ok(system.includes('state.systemView === "'+view+'"')||view==='resources',r);
    else if(kind==='analytics')assert.ok(deck.includes(view),r+' is not an analytics deck chapter');
    else if(r==='home.today')assert.match(js,/function renderToday\(\)/);
    else if(r==='slot')assert.ok(l.leaf.module,l.leaf.route+' is a mount point without a module name');
    else assert.ok(leafBody.includes('r === "'+r+'"'),r+' is not dispatched by leafBody');
  }
});

test('the in-flight PRs only have to register a renderer',()=>{
  const slots=Object.fromEntries(N.leaves().filter(l=>l.leaf.module).map(l=>[l.leaf.route,l.leaf.module]));
  assert.deepEqual(slots,{'#sell:store:marketplace':'marketplace','#sell:store:direct':'musicDirect','#sell:music:lyrics':'lyrics','#create:level-forge':'prim3Levels','#sell:music:artists':'musicLabel','#system:eup':'eup'});
});

test('E=Up is an owner door under System: #products:eup and its old names land on #system:eup',()=>{
  const r=N.resolve('#products:eup');assert.equal(r.entry.leaf.route,'#system:eup');assert.equal(r.legacy,true);
  for(const q of ['e=up','civic league','environmental justice league'])assert.equal(N.search(q)[0].route,'#system:eup',q);
  for(const q of ['companies & finance','sources & review'])assert.ok(N.search(q).some(x=>x.route==='#system:eup'),q);
  assert.equal(N.resolve('#system:eup').legacy,false);
});

test('the palette finds a view by its old name',()=>{
  for(const [q,route] of [['desk bot','#people:inbox:ai-reply'],['pipeline','#people:deals:pipeline'],['crm','#people:deals:pipeline'],['vault','#sell:music:catalog'],['funding','#system:uprise:funding'],['build code','#system:build'],['halo','#insights:halo'],['front page','#create:front-page'],['renewals','#sell:payments:renewals'],['observability','#system:observability']])
    assert.equal(N.search(q)[0].route,route,q);
  assert.equal(N.entries().length,N.leaves().length);
});

test('every navigation surface reads NAV; none keeps its own list',async()=>{
  const [html,v2,reg,core,site,polish]=await Promise.all(['control.html','js/control-room-v2.js','js/control-registry.js','js/control-room/workspace-core.js','js/site-navigation.js','js/control-room-polish.js'].map(read));
  assert.match(v2,/function renderNav\(\)[\s\S]*NAVI\.phoneSections\(\)\.map\(function \(s\)/,'sidebar and phone bar');
  assert.match(v2,/NAVI\.moreLinks\(\)/,'More sheet');
  assert.match(v2,/function paletteCommands\(q\)[\s\S]*NAVI\.search\(q\)/,'⌘K palette');
  assert.match(reg,/var SURFACES = N\.entries\(\)/,'registry');
  assert.match(core,/NAVI\.leaves\(\)\.map/,'owner workspace + shared bar routes');
  assert.match(site,/js\/control-room\/nav\.js/,'the shared bar loads NAV before the routes');
  assert.doesNotMatch(html,/data-surface=/);
  assert.doesNotMatch(v2,/\["Work · Inbox"|var SURFACES = \[/);
  assert.ok(N.resolve('#system:overview').entry.leaf.route==='#system:overview'&&polish.includes('#system:overview'),'polish hops to a live NAV route');
});

test('the shared bar\'s Control button: one tap opens the NAV sections, two taps go to Today, with a haptic tick',async()=>{
  const [site,css]=await Promise.all([read('js/site-navigation.js'),read('css/site-navigation.css')]);
  assert.match(site,/button\.onclick = controlTap;/);
  assert.match(site,/const DOUBLE_TAP_MS = 350;/);
  assert.match(site,/lastControlTap !== null && now - lastControlTap <= DOUBLE_TAP_MS/,'a first tap right after load is never a double tap');
  assert.match(site,/go\(controlHref\('#home:today'\)\)/);
  assert.match(site,/prefers-reduced-motion: reduce\)'\)\.matches\) return;\s*if \(navigator\.vibrate\)/,'haptics respect reduced motion and are optional');
  assert.match(site,/N\.NAV\.forEach\(section =>/,'the panel\'s sections come from NAV');
  assert.match(css,/\.mcc-section\{[^}]*min-height:62px/);
  assert.match(css,/\.mcc-sections\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
});


test('Inbox display consolidates People without breaking either deep-link vocabulary',()=>{
  assert.equal(N.section('people').label,'Inbox');
  assert.equal(N.section('insights').label,'Analytics');
  for(const [route,canonical] of [['#inbox','#people:inbox:conversations'],['#inbox:contacts','#people:contacts'],['#inbox:inbox:ai-reply','#people:inbox:ai-reply']]) assert.equal(N.resolve(route).entry.leaf.route,canonical);
});

test('unfinished mount points are not offered until their module registers; they stay routable',()=>{
  const slots=N.leaves().filter(l=>l.leaf.module);
  assert.equal(slots.length,6,'the six unfinished views');
  for(const l of slots){
    assert.equal(N.isShown(l.leaf),false,l.leaf.route+' is hidden while its module is absent');
    assert.equal(N.resolve(l.leaf.route).entry.leaf.route,l.leaf.route,l.leaf.route+' still resolves');
    assert.ok(N.search(l.leaf.label)[0],'the palette still finds '+l.leaf.label);
  }
  const offered=N.NAV.flatMap(s=>N.shownItems(s).flatMap(it=>it.views?N.shownViews(it):[it]));
  assert.ok(offered.every(x=>!x.module),'no slot is offered');
  assert.equal(N.shownViews(N.section('sell').items.find(i=>i.id==='music')).length,1,'Music keeps only Review & catalog');
  assert.equal(N.shownItems(N.section('create')).some(i=>i.id==='level-forge'),false);
  assert.equal(N.shownItems(N.section('system')).some(i=>i.id==='eup'),false);
  globalThis.CR.marketplace={};
  assert.equal(N.isShown(N.resolve('#sell:store:marketplace').entry.leaf),true,'a registered module appears');
  delete globalThis.CR.marketplace;
});

test('System: one Status page in the tabs; Command, Workload, Activity, Resources, Apps and Build sit under Advanced and still resolve',()=>{
  const sys=N.section('system');
  assert.deepEqual(N.shownItems(sys).map(i=>i.id),['overview'],'one Status page');
  assert.equal(sys.items[0].label,'Status');
  assert.deepEqual(N.advancedLeaves(sys).map(l=>l.leaf.route),['#system:command','#system:workload','#system:observability','#system:resources','#system:apps','#system:build']);
  for(const r of ['#system:workload','#system:build','#apps','#create:build','#system:command'])assert.equal(N.isAdvanced(N.resolve(r).entry),true,r);
  assert.equal(N.resolve('#system:overview').entry.leaf.label,'Status');
  assert.equal(N.isAdvanced(N.resolve('#system:overview').entry),false);
  assert.equal(N.search('workload')[0].route,'#system:workload','the palette still finds an advanced view');
});

test('Sell → Orders is one list (type filter inside it); the two raw record tables are Advanced',()=>{
  const orders=N.section('sell').items.find(i=>i.id==='orders');
  assert.deepEqual(N.shownViews(orders).map(v=>v.route),['#sell:orders:all']);
  assert.equal(N.shownViews(orders)[0].label,'Orders');
  assert.deepEqual(N.advancedLeaves(N.section('sell')).map(l=>l.leaf.route),['#sell:orders:order-records','#sell:orders:booking-records','#sell:store:operations']);
  for(const r of ['#work:orders','#work:bookings'])assert.equal(N.isAdvanced(N.resolve(r).entry),true,r);
  assert.equal(N.search('all orders')[0].route,'#sell:orders:all');
});

test('Analytics is one Overview; Audience…Data explorer are Advanced and keep their routes',()=>{
  const a=N.section('insights');
  assert.deepEqual(N.shownItems(a).map(i=>i.id),['overview']);
  assert.deepEqual(N.advancedLeaves(a).map(l=>l.item.id),['audience','journeys','content','business','intelligence','cameras','adaptive','health','data']);
  for(const q of ['cameras','adaptive','site health','data explorer'])assert.ok(N.search(q).some(x=>x.section==='insights'&&N.isAdvanced(N.resolve(x.route).entry)),q);
  assert.equal(N.resolve('#insights:cameras').entry.leaf.renderer,'analytics.cameras');
  assert.equal(N.resolve('#analytics').entry.leaf.route,'#insights:overview');
});

test('Inbox: Messages and Contacts; Companies and Relationships are filters of Contacts; the follow-through tools are Advanced',()=>{
  const P=N.section('people');
  assert.deepEqual(N.shownItems(P).map(i=>i.id),['inbox','contacts']);
  assert.deepEqual(N.shownViews(P.items.find(i=>i.id==='inbox')).map(v=>v.id),['conversations']);
  const g=N.facetGroup(N.resolve('#people:contacts').entry);
  assert.deepEqual(g.leaves.map(l=>l.leaf.route),['#people:contacts','#people:companies','#people:clients:relationships']);
  assert.deepEqual(N.facetGroup(N.resolve('#people:companies').entry).leaves.map(l=>l.leaf.route),g.leaves.map(l=>l.leaf.route));
  assert.deepEqual(N.advancedLeaves(P).map(l=>l.leaf.route),['#people:inbox:ai-reply','#people:deals:pipeline','#people:deals:tasks','#people:clients:clients','#people:clients:projects','#people:clients:deliverables','#people:outreach']);
  for(const old of ['#work:companies','#work:relationships','#work:people'])assert.ok(N.resolve(old).entry.leaf.route.startsWith('#people:'),old);
  assert.equal(N.resolve('#work:projects').entry.leaf.route,'#people:clients:projects');
});

test('Sidebar: Today, Inbox, Sell, Create and one More; Analytics, System, Music review, Equity Uprise and Halo live under More',()=>{
  assert.deepEqual(N.phoneSections().map(s=>s.id),['home','people','sell','create']);
  assert.deepEqual(N.moreLinks().map(l=>l.label),['Analytics','Music review','Equity Uprise','Halo globe','System']);
  assert.deepEqual(N.moreLinks().map(l=>l.route),['#insights:overview','#sell:music:catalog','#system:uprise:missions','#insights:halo','#system:overview']);
  for(const l of N.moreLinks()){assert.ok(N.resolve(l.route).entry,l.route);assert.equal(N.inMore(N.resolve(l.route).entry),true,l.route);}
  assert.equal(N.inMore(N.resolve('#sell:orders:all').entry),false);
  assert.deepEqual(N.shownItems(N.section('sell')).map(i=>i.id),['orders','payments']);
  assert.deepEqual(N.shownItems(N.section('create')).map(i=>i.id),['projects','publish']);
  assert.deepEqual(N.shownViews(N.section('create').items.find(i=>i.id==='publish')).map(v=>v.id),['channels','schedule']);
  /* the everyday destinations: primary tabs/views per primary section, plus More */
  const primary=['home','people','sell','create'].flatMap(id=>N.shownItems(N.section(id)).flatMap(i=>i.views?N.shownViews(i):[i]));
  assert.equal(primary.length,11,'eleven everyday views');
  assert.equal(primary.length+N.moreLinks().length,16,'plus five More destinations');
  const total=N.leaves().length;assert.equal(total,54,'nothing was removed');
});
