import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { handleOsModules, handleOsWebhook, DEFAULT_OS_MODULES, requireModuleAccessFor } from '../src/os/modules.js';
import { workModuleFor } from '../src/work.js';

const OWNER = '00000000-0000-4000-8000-000000000003';
const MEMBER = '00000000-0000-4000-8000-000000000009';
const HOUSE_ORG = '00000000-0000-4000-8000-000000000001';

function stripeSig(secret, body, timestamp = Math.floor(Date.now() / 1000)) {
  const mac = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${mac}`;
}

function makeEnv({ sqlPending = false } = {}) {
  const calls = [];
  const state = {
    profiles: [
      { id: OWNER, handle: 'matthew', display_name: 'Matthew McCluster', role: 'owner' },
      { id: MEMBER, handle: 'creator', display_name: 'Studio Member', role: 'member' }
    ],
    userModules: [
      { user_id: MEMBER, module_key: 'inbox', enabled: true, source: 'stripe_subscription', billing_mode: 'subscription', status: 'active', current_period_end: new Date(Date.now() + 86400_000).toISOString(), note: '' }
    ],
    events: []
  };
  const catalog = DEFAULT_OS_MODULES.map(m => ({
    ...m,
    stripe_monthly_price_id: m.pricing_model === 'subscription' || m.pricing_model === 'both' ? `price_${m.module_key.replace(/-/g, '')}Monthly` : null,
    stripe_one_time_price_id: m.pricing_model === 'one_time' || m.pricing_model === 'both' ? `price_${m.module_key.replace(/-/g, '')}OneTime` : null
  }));
  const env = {
    SUPABASE_URL: 'https://supabase.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'sb-service-fixture',
    STRIPE_SECRET_KEY: 'sk_test_fixture',
    OS_STRIPE_WEBHOOK_SECRET: 'whsec_fixture_secret'
  };
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, method: init.method || 'GET', body: init.body });
    if (url === `${env.SUPABASE_URL}/auth/v1/user`) {
      const auth = init.headers?.authorization || '';
      if (auth === 'Bearer tok-owner') return json({ id: OWNER, email: 'matt@mccluster.org' });
      if (auth === 'Bearer tok-member') return json({ id: MEMBER, email: 'member@example.com' });
      return json({ error: 'invalid' }, 401);
    }
    if (url.startsWith(`${env.SUPABASE_URL}/rest/v1/`)) {
      const rel = url.slice(`${env.SUPABASE_URL}/rest/v1/`.length);
      if (rel.startsWith('orgs?')) return json([{ id: HOUSE_ORG }]);
      if (rel.startsWith('org_members?')) {
        if (rel.includes(`profile_id=eq.${OWNER}`)) return json([{ org_id: HOUSE_ORG }]);
        return json([]);
      }
      if (sqlPending && (rel.includes('os_modules') || rel.includes('os_user_modules') || rel.includes('os_resolve_user_modules'))) {
        return json({ code: 'PGRST202', message: 'Could not find the function public.os_resolve_user_modules in the schema cache' }, 404);
      }
      if (rel === 'rpc/os_resolve_user_modules') {
        const { p_user_id, p_is_admin } = JSON.parse(init.body);
        return json(catalog
          .filter(m => p_is_admin || m.access_mode !== 'admin_only')
          .map(m => {
            const ov = state.userModules.find(u => u.user_id === p_user_id && u.module_key === m.module_key);
            const unlocked = p_is_admin ? true : ov ? Boolean(ov.enabled && ov.status === 'active') : (m.access_mode === 'public' || (Boolean(p_user_id) && m.access_mode === 'free'));
            return { ...m, unlocked, entitlement_source: p_is_admin ? 'house_owner' : (ov?.source || null), billing_mode: ov?.billing_mode || null, status: ov?.status || null };
          }));
      }
      if (rel === 'rpc/os_user_has_module') {
        const { p_user_id, p_module_key } = JSON.parse(init.body);
        const m = catalog.find(c => c.module_key === p_module_key);
        const u = state.userModules.find(r => r.user_id === p_user_id && r.module_key === p_module_key);
        if (!m || m.enabled === false) return json(false);
        if (u?.source === 'admin_override') return json(Boolean(u.enabled && u.status === 'active'));
        if (m.access_mode === 'public' || m.access_mode === 'free') return json(true);
        return json(Boolean(m.access_mode === 'paid' && u?.enabled && u.status === 'active'));
      }
      if (rel.startsWith('os_modules?')) {
        if (init.method === 'PATCH') {
          const patch = JSON.parse(init.body);
          const match = /module_key=eq\.([^&]+)/.exec(rel)?.[1];
          const mod = catalog.find(c => c.module_key === decodeURIComponent(match || ''));
          if (!mod) return json([]);
          Object.assign(mod, patch);
          return json([mod]);
        }
        const match = /module_key=eq\.([^&]+)/.exec(rel)?.[1];
        if (match) return json(catalog.filter(c => c.module_key === decodeURIComponent(match)));
        return json(catalog);
      }
      if (rel.startsWith('eu_profiles?')) return json(state.profiles);
      if (rel.startsWith('os_user_modules')) {
        if (init.method === 'POST') {
          const row = JSON.parse(init.body);
          const idx = state.userModules.findIndex(u => u.user_id === row.user_id && u.module_key === row.module_key);
          if (idx >= 0) state.userModules[idx] = { ...state.userModules[idx], ...row };
          else state.userModules.push(row);
          return json([row]);
        }
        if (init.method === 'PATCH') {
          const u = /user_id=eq\.([^&]+)/.exec(rel)?.[1];
          const m = /module_key=eq\.([^&]+)/.exec(rel)?.[1];
          const row = state.userModules.find(r => r.user_id === u && r.module_key === m);
          if (row) Object.assign(row, JSON.parse(init.body));
          return json([]);
        }
        if (init.method === 'DELETE') {
          const u = /user_id=eq\.([^&]+)/.exec(rel)?.[1];
          const m = /module_key=eq\.([^&]+)/.exec(rel)?.[1];
          state.userModules = state.userModules.filter(r => !(r.user_id === u && r.module_key === m));
          return json([]);
        }
        const u = /user_id=eq\.([^&]+)/.exec(rel)?.[1];
        const m = /module_key=eq\.([^&]+)/.exec(rel)?.[1];
        if (u && m) return json(state.userModules.filter(r => r.user_id === u && r.module_key === m));
        return json(state.userModules);
      }
      if (rel.startsWith('os_module_events')) {
        if (init.method === 'POST') { state.events.push(JSON.parse(init.body)); return json([]); }
        if (rel.includes('detail=cs.')) {
          const u = /user_id=eq\.([^&]+)/.exec(rel)?.[1];
          const m = /module_key=eq\.([^&]+)/.exec(rel)?.[1];
          return json(state.events.filter(e => e.user_id === u && e.module_key === m && e.detail?.has_prior === true).reverse().slice(0, 1));
        }
        const id = /event_id=eq\.([^&]+)/.exec(rel)?.[1];
        return json(state.events.filter(e => e.event_id === id));
      }
    }
    if (url === 'https://api.stripe.com/v1/checkout/sessions') {
      return json({ id: 'cs_test_123', url: 'https://checkout.stripe.com/c/pay/cs_test_123' });
    }
    if (url === 'https://api.stripe.com/v1/checkout/sessions/cs_test_paid') {
      return json({ id: 'cs_test_paid', mode: 'payment', payment_status: 'paid', customer: 'cus_test_1', metadata: { mccluster_user_id: MEMBER, os_module_key: 'song-test', os_billing_mode: 'one_time' } });
    }
    if (url === 'https://api.stripe.com/v1/subscriptions/sub_test1') {
      return json({ id: 'sub_test1', customer: 'cus_test1', status: 'canceled', metadata: { mccluster_user_id: MEMBER, os_module_key: 'inbox', os_billing_mode: 'subscription' }, items: { data: [{ price: { id: 'price_inboxMonthly' }, current_period_end: Math.floor(Date.now() / 1000) + 1000 }] } });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  return { env, state, calls, restore: () => { globalThis.fetch = originalFetch; } };
}

test('GET /v1/os/modules differentiates guest, member purchases, and house owner', async () => {
  const ctx = makeEnv();
  try {
    const guestRes = await handleOsModules(new Request('https://api.mccluster.org/v1/os/modules'), ctx.env);
    assert.equal(guestRes.status, 200);
    const guest = await guestRes.json();
    assert.equal(guest.is_admin, false);
    assert.equal(guest.modules.find(m => m.module_key === 'marketplace').unlocked, true);
    assert.equal(guest.modules.find(m => m.module_key === 'inbox').unlocked, false);
    assert.equal(guest.modules.some(m => m.module_key === 'module-controls'), false);

    const memberRes = await handleOsModules(new Request('https://api.mccluster.org/v1/os/modules', { headers: { authorization: 'Bearer tok-member' } }), ctx.env);
    const member = await memberRes.json();
    assert.equal(member.is_admin, false);
    assert.equal(member.modules.find(m => m.module_key === 'home').unlocked, true);
    assert.equal(member.modules.find(m => m.module_key === 'inbox').unlocked, true);
    assert.equal(member.modules.find(m => m.module_key === 'orders').unlocked, false);

    const ownerRes = await handleOsModules(new Request('https://api.mccluster.org/v1/os/modules', { headers: { authorization: 'Bearer tok-owner' } }), ctx.env);
    const owner = await ownerRes.json();
    assert.equal(owner.is_admin, true);
    assert.equal(owner.modules.length, 36);
    assert.ok(owner.modules.every(m => m.unlocked === true));
  } finally {
    ctx.restore();
  }
});

test('admin routes deny non-owners and allow owner toggle + mixed module pricing', async () => {
  const ctx = makeEnv();
  try {
    const denyRes = await handleOsModules(new Request('https://api.mccluster.org/v1/os/admin/toggle', {
      method: 'POST',
      headers: { authorization: 'Bearer tok-member', 'content-type': 'application/json' },
      body: JSON.stringify({ user_id: MEMBER, module_key: 'orders', enabled: true })
    }), ctx.env);
    assert.equal(denyRes.status, 403);

    const toggleRes = await handleOsModules(new Request('https://api.mccluster.org/v1/os/admin/toggle', {
      method: 'POST',
      headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' },
      body: JSON.stringify({ user_id: MEMBER, module_key: 'orders', enabled: true, note: 'Beta access' })
    }), ctx.env);
    assert.equal(toggleRes.status, 200);
    const memberAfter = await (await handleOsModules(new Request('https://api.mccluster.org/v1/os/modules', { headers: { authorization: 'Bearer tok-member' } }), ctx.env)).json();
    assert.equal(memberAfter.modules.find(m => m.module_key === 'orders').unlocked, true);

    const patchRes = await handleOsModules(new Request('https://api.mccluster.org/v1/os/admin/module', {
      method: 'POST',
      headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' },
      body: JSON.stringify({ module_key: 'orders', pricing_model: 'both', one_time_price_cents: 9900 })
    }), ctx.env);
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.module.pricing_model, 'both');
    assert.equal(patched.module.one_time_price_cents, 9900);
  } finally {
    ctx.restore();
  }
});

test('POST /v1/os/checkout enforces auth and per-module billing_mode', async () => {
  const ctx = makeEnv();
  try {
    const anon = await handleOsModules(new Request('https://api.mccluster.org/v1/os/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ module_key: 'inbox', billing_mode: 'subscription' })
    }), ctx.env);
    assert.equal(anon.status, 401);

    const wrongMode = await handleOsModules(new Request('https://api.mccluster.org/v1/os/checkout', {
      method: 'POST',
      headers: { authorization: 'Bearer tok-member', 'content-type': 'application/json' },
      body: JSON.stringify({ module_key: 'orders', billing_mode: 'one_time' })
    }), ctx.env);
    assert.equal(wrongMode.status, 400);

    const goodCheckout = await handleOsModules(new Request('https://api.mccluster.org/v1/os/checkout', {
      method: 'POST',
      origin: 'https://mccluster.org',
      headers: { authorization: 'Bearer tok-member', origin: 'https://mccluster.org', 'content-type': 'application/json' },
      body: JSON.stringify({ module_key: 'ai', billing_mode: 'one_time' })
    }), ctx.env);
    assert.equal(goodCheckout.status, 200);
    const payload = await goodCheckout.json();
    assert.equal(payload.session_id, 'cs_test_123');
    assert.equal(payload.billing_mode, 'one_time');
  } finally {
    ctx.restore();
  }
});

test('POST /v1/os/webhook verifies Stripe signature, grants one-time unlocks, and revokes canceled subscriptions', async () => {
  const ctx = makeEnv();
  try {
    const badSig = await handleOsWebhook(new Request('https://api.mccluster.org/v1/os/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': 't=1,v1=deadbeef' },
      body: '{}'
    }), ctx.env);
    assert.equal(badSig.status, 400);

    const paidEvent = JSON.stringify({
      id: 'evt_one_time_1',
      type: 'checkout.session.completed',
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      data: { object: { id: 'cs_test_paid', mode: 'payment' } }
    });
    const okPaid = await handleOsWebhook(new Request('https://api.mccluster.org/v1/os/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': stripeSig(ctx.env.OS_STRIPE_WEBHOOK_SECRET, paidEvent) },
      body: paidEvent
    }), ctx.env);
    assert.equal(okPaid.status, 200);
    assert.equal(ctx.state.userModules.find(u => u.module_key === 'song-test')?.source, 'stripe_one_time');

    const cancelEvent = JSON.stringify({
      id: 'evt_sub_cancel_1',
      type: 'customer.subscription.deleted',
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      data: { object: { id: 'sub_test1' } }
    });
    const okCancel = await handleOsWebhook(new Request('https://api.mccluster.org/v1/os/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': stripeSig(ctx.env.OS_STRIPE_WEBHOOK_SECRET, cancelEvent) },
      body: cancelEvent
    }), ctx.env);
    assert.equal(okCancel.status, 200);
    assert.equal(ctx.state.userModules.find(u => u.module_key === 'inbox')?.enabled, false);
  } finally {
    ctx.restore();
  }
});

test('GET /v1/os/modules degrades gracefully with pending_sql=true and toggle fails closed when SQL is pending', async () => {
  const ctx = makeEnv({ sqlPending: true });
  try {
    const readRes = await handleOsModules(new Request('https://api.mccluster.org/v1/os/modules', { headers: { authorization: 'Bearer tok-owner' } }), ctx.env);
    assert.equal(readRes.status, 200);
    const body = await readRes.json();
    assert.equal(body.pending_sql, true);
    assert.equal(body.is_admin, true);
    assert.equal(body.modules.length, 36);

    const toggleRes = await handleOsModules(new Request('https://api.mccluster.org/v1/os/admin/toggle', {
      method: 'POST',
      headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' },
      body: JSON.stringify({ user_id: MEMBER, module_key: 'orders', enabled: true })
    }), ctx.env);
    assert.equal(toggleRes.status, 503);
    const err = await toggleRes.json();
    assert.equal(err.code, 'OS_MODULES_SQL_PENDING');
  } finally {
    ctx.restore();
  }
});

const toggle = (ctx, body) => handleOsModules(new Request('https://api.mccluster.org/v1/os/admin/toggle', {
  method: 'POST',
  headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' },
  body: JSON.stringify(body)
}), ctx.env);

test('an admin override keeps the Stripe purchase it covers, and clearing it restores the purchase', async () => {
  const ctx = makeEnv();
  try {
    const purchase = () => ctx.state.userModules.find(r => r.user_id === MEMBER && r.module_key === 'inbox');
    const before = { ...purchase(), stripe_subscription_id: 'sub_keep' };
    Object.assign(purchase(), before);

    assert.equal((await toggle(ctx, { user_id: MEMBER, module_key: 'inbox', enabled: false, note: 'pause' })).status, 200);
    assert.equal(purchase().source, 'admin_override');
    assert.equal(purchase().enabled, false);
    assert.equal(purchase().current_period_end, null, 'the override carries no period of its own');
    assert.equal(purchase().stripe_subscription_id, 'sub_keep', 'Stripe linkage is untouched');

    /* a second toggle while overridden carries the same purchase forward */
    assert.equal((await toggle(ctx, { user_id: MEMBER, module_key: 'inbox', enabled: true })).status, 200);
    const cleared = await (await toggle(ctx, { user_id: MEMBER, module_key: 'inbox', clear_override: true })).json();
    assert.equal(cleared.cleared, true);
    assert.equal(cleared.restored, true);
    const after = purchase();
    assert.ok(after, 'the purchase row is not deleted');
    for (const k of ['source', 'billing_mode', 'status', 'enabled', 'current_period_end']) assert.equal(after[k], before[k], k);
    assert.equal(after.stripe_subscription_id, 'sub_keep');

    /* clearing again is a no-op: a purchase without an override is left alone */
    const again = await (await toggle(ctx, { user_id: MEMBER, module_key: 'inbox', clear_override: true })).json();
    assert.equal(again.cleared, false);
    assert.equal(purchase().source, 'stripe_subscription');

    /* an override with no purchase under it is removed on clear */
    await toggle(ctx, { user_id: MEMBER, module_key: 'orders', enabled: true });
    await toggle(ctx, { user_id: MEMBER, module_key: 'orders', clear_override: true });
    assert.equal(ctx.state.userModules.some(r => r.user_id === MEMBER && r.module_key === 'orders'), false);
  } finally {
    ctx.restore();
  }
});

test('a Stripe event during an override updates the held purchase, not the override', async () => {
  const ctx = makeEnv();
  try {
    await toggle(ctx, { user_id: MEMBER, module_key: 'inbox', enabled: true, note: 'comp' });
    const body = JSON.stringify({ id: 'evt_under_override', type: 'customer.subscription.updated', created: Math.floor(Date.now() / 1000), livemode: false, data: { object: { id: 'sub_test1' } } });
    const res = await handleOsWebhook(new Request('https://api.mccluster.org/v1/os/webhook', { method: 'POST', headers: { 'stripe-signature': stripeSig(ctx.env.OS_STRIPE_WEBHOOK_SECRET, body) }, body }), ctx.env);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).held_by_override, true);
    const row = ctx.state.userModules.find(r => r.user_id === MEMBER && r.module_key === 'inbox');
    assert.equal(row.source, 'admin_override');
    assert.equal(row.enabled, true, 'the comp stays on while the subscription is canceled');
    assert.equal(row.stripe_subscription_id, 'sub_test1');
    await toggle(ctx, { user_id: MEMBER, module_key: 'inbox', clear_override: true });
    assert.equal(row.source, 'stripe_subscription');
    assert.equal(row.status, 'canceled', 'clearing restores the purchase as Stripe last reported it');
    assert.equal(row.enabled, false);
  } finally {
    ctx.restore();
  }
});

test('Work routes check the module entitlement on the server', async () => {
  const ctx = makeEnv();
  try {
    assert.equal(workModuleFor('/v1/work/orders'), 'orders');
    assert.equal(workModuleFor('/v1/work/companies/abc'), 'crm');
    assert.equal(workModuleFor('/v1/work/leads'), 'deals');
    assert.equal(workModuleFor('/v1/work/unknown'), null);
    await assert.rejects(requireModuleAccessFor(ctx.env, { id: MEMBER }, 'orders'), err => err.status === 403 && err.code === 'MODULE_LOCKED');
    assert.equal((await requireModuleAccessFor(ctx.env, { id: MEMBER }, 'inbox')).is_admin, false, 'a paid subscription opens its module');
    assert.equal((await requireModuleAccessFor(ctx.env, { id: OWNER }, 'orders')).is_admin, true, 'the house owner passes');
    await toggle(ctx, { user_id: MEMBER, module_key: 'orders', enabled: true });
    assert.equal((await requireModuleAccessFor(ctx.env, { id: MEMBER }, 'orders')).is_admin, false, 'an override opens it');
    await assert.rejects(requireModuleAccessFor(ctx.env, null, 'orders'), err => err.status === 401);
  } finally {
    ctx.restore();
  }
});
