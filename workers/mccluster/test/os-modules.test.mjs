import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { handleOsModules, handleOsWebhook, DEFAULT_OS_MODULES } from '../src/os/modules.js';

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
        if (init.method === 'DELETE') {
          const u = /user_id=eq\.([^&]+)/.exec(rel)?.[1];
          const m = /module_key=eq\.([^&]+)/.exec(rel)?.[1];
          state.userModules = state.userModules.filter(r => !(r.user_id === u && r.module_key === m));
          return json([]);
        }
        return json(state.userModules);
      }
      if (rel.startsWith('os_module_events')) {
        if (init.method === 'POST') { state.events.push(JSON.parse(init.body)); return json([]); }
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
