/* ComputeOS economics v1.3: the properties the money depends on, not just sample numbers.
   js/compute/economics.mjs; spec docs/control-plane/COMPUTEOS-ECONOMICS.md. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../../js/compute/economics.mjs';

const LLM = { paramsB: 8, bits: 4, tokensIn: 500, tokensOut: 1000 };
const TRUSTED = { verifiedJobs: 500, verifiedNcu: 1e6, benchmarked: true };

/* ---------- the unit ---------- */

test('NCU is hardware-independent: no field of any workload describes the device', () => {
  assert.equal(E.workNcu('llm', LLM).ncu, E.workNcu('llm', { ...LLM }).ncu);
  for (const k of Object.keys(E.WORKLOADS)) assert.ok(!E.WORKLOADS[k].fields.some(f => /gpu|device|watt|tflop/i.test(f)), k);
});

test('the reference device does one NCU per second, by definition', () => {
  assert.equal(E.workNcu('generic', { flops: E.REFERENCE.flopsPerSecond }).ncu, 1);
  assert.equal(E.workNcu('generic', { bytes: E.REFERENCE.bytesPerSecond }).ncu, 1);
  assert.equal(E.estimatedSpeed('rtx-4090'), 1);
});

test('roofline: single-stream decode is memory-bound, training compute-bound, work linear in output', () => {
  const one = E.workNcu('llm', { paramsB: 8, tokensOut: 100 }), two = E.workNcu('llm', { paramsB: 8, tokensOut: 200 });
  assert.equal(one.bound, 'memory');
  assert.ok(Math.abs(two.ncu - 2 * one.ncu) <= 2e-6, "linear to the engine's 6-decimal rounding");
  assert.equal(E.workNcu('training', { paramsB: 1, tokens: 1e6 }).bound, 'compute');
});

test('v1.2: nothing to do costs nothing (zero images, zero tokens, zero seconds)', () => {
  assert.equal(E.workNcu('diffusion', { paramsB: 2.6, megapixels: 1, steps: 30, images: 0 }).ncu, 0);
  assert.ok(E.workNcu('diffusion', { paramsB: 2.6, megapixels: 1, steps: 30 }).ncu > 0, 'a missing images count still means one image');
  assert.equal(E.workNcu('llm', { paramsB: 8, tokensIn: 0, tokensOut: 0 }).ncu, 0);
  assert.equal(E.workNcu('embedding', { paramsB: 0.3, tokens: 0 }).ncu, 0);
  assert.equal(E.workNcu('transcription', { paramsB: 1.5, audioSeconds: 0 }).ncu, 0);
  assert.equal(E.workNcu('generic', {}).ncu, 0);
});

test('batching amortises the weight read in both phases; prompt FLOPs are not shared', () => {
  const q = { paramsB: 70, bits: 4, tokensIn: 4000, tokensOut: 1 };
  const solo = E.workNcu('llm', q).phases, batched = E.workNcu('llm', { ...q, batch: 8 }).phases;
  assert.equal(batched[0].bytes, solo[0].bytes / 8);
  assert.equal(batched[0].flops, solo[0].flops);
  assert.ok(E.workNcu('llm', { ...LLM, batch: 16 }).ncu < E.workNcu('llm', LLM).ncu);
});

test('v1.2: a mixture-of-experts model is charged for its active parameters, not its whole size', () => {
  const dense = E.workNcu('llm', { paramsB: 235, bits: 4, tokensIn: 0, tokensOut: 100 });
  const moe = E.workNcu('llm', { paramsB: 235, activeParamsB: 22, bits: 4, tokensIn: 0, tokensOut: 100 });
  assert.ok(moe.ncu < dense.ncu / 5);
  assert.equal(E.workNcu('llm', { paramsB: 8, activeParamsB: 80, tokensOut: 10 }).ncu, E.workNcu('llm', { paramsB: 8, tokensOut: 10 }).ncu, 'active never exceeds total');
});

test('v1.2: long contexts pay for their KV-cache reads, per request (never shared by the batch)', () => {
  const q = { paramsB: 8, tokensOut: 100, batch: 16 };
  const short = E.workNcu('llm', q).ncu;
  const long = E.workNcu('llm', { ...q, contextTokens: 100000, kvBytesPerToken: 131072 }).ncu;
  assert.ok(long > short * 5);
});

/* ---------- price, through the gateway's rule ---------- */

test('v1.2: retail is compute_retail_microusd and the charge is whole credits, as the database does it', () => {
  assert.equal(E.retailMicroUsd(750, 2500), 1000);              // ceil(750 / 0.75)
  assert.equal(E.retailMicroUsd(0, 2500), 0);
  assert.throws(() => E.retailMicroUsd(10, 10000), /invalid margin/);
  assert.equal(E.creditsForMicroUsd(980), 1);                     // ceil, with the 1-credit minimum
  assert.equal(E.creditsForMicroUsd(1001), 2);
  assert.equal(E.creditsForMicroUsd(0), 1);
  const r = E.quote({ kind: 'llm', quantities: LLM });
  assert.equal(r.retailMicroUsd, E.retailMicroUsd(r.costMicroUsd, E.POLICY.marginBps));
  assert.equal(r.credits, E.creditsForMicroUsd(r.retailMicroUsd));
  assert.equal(r.microUsd, r.credits * 1000, 'the customer pays whole credits');
  assert.equal(r.mcc, r.credits);
  assert.equal(r.live, false);
});

test('a quote\'s lines add up to what is charged, exactly, in micro-dollars', () => {
  for (const [kind, q] of [['llm', LLM], ['diffusion', { paramsB: 2.6, megapixels: 1, steps: 30 }], ['transcription', { paramsB: 1.55, audioSeconds: 600 }], ['training', { paramsB: 1, tokens: 1e7 }], ['llm', { paramsB: 0.1, tokensOut: 1 }]]) {
    for (const extra of [{}, { gbMoved: 1.3, gbHours: 7 }, { utilization: 0.95 }]) {
      const r = E.quote({ kind, quantities: q, ...extra });
      assert.equal(Object.values(r.lines).reduce((a, v) => a + v, 0), r.microUsd, kind + ' ' + JSON.stringify(extra));
      for (const v of Object.values(r.lines)) assert.ok(Number.isInteger(v) && v >= 0);
    }
  }
});

test('the default margin reproduces v1\'s 1.65× and lands near the 60/30/10 target', () => {
  assert.ok(Math.abs(1 / (1 - E.POLICY.marginBps / 10000) - 1.65) < 0.001);
  const r = E.quote({ kind: 'llm', quantities: { ...LLM, tokensOut: 100000 } });  // large enough that credit rounding is noise
  assert.ok(r.split.provider > 0.55 && r.split.provider < 0.62, 'provider ' + r.split.provider);
  assert.ok(r.split.margin > 0.27 && r.split.margin < 0.33, 'margin ' + r.split.margin);
  assert.ok(r.split.reserve > 0.07 && r.split.reserve < 0.11, 'reserve ' + r.split.reserve);
});

test('v1.2: verification is one pooled rate: a customer never pays more for landing on a new device', () => {
  const r = E.quote({ kind: 'llm', quantities: LLM });
  assert.equal(r.verificationRate, E.POLICY.audit.pooledRate);
  assert.ok(!('auditRate' in r));
  assert.deepEqual(E.quote({ kind: 'llm', quantities: LLM, auditRate: 1 }).lines, r.lines, 'a per-node audit rate is not a pricing input');
});

test('surge is bounded and providers share it', () => {
  assert.equal(E.surgeMultiplier(0.5), 1);
  assert.equal(E.surgeMultiplier(7), 1 + E.POLICY.surge.strength);
  const big = { ...LLM, tokensOut: 100000 };
  assert.ok(E.quote({ kind: 'llm', quantities: big, utilization: 1 }).lines.provider > E.quote({ kind: 'llm', quantities: big, utilization: 0.2 }).lines.provider);
});

/* ---------- earnings: measured, not spec sheets ---------- */

test('v1.2: pay uses measured speed; a spec-sheet figure is flagged estimated', () => {
  const est = E.providerEarnings({ hardwareKey: 'rtx-4090' });
  assert.equal(est.estimated, true);
  const measured = E.providerEarnings({ hardwareKey: 'rtx-4090', speed: 0.8 });
  assert.equal(measured.estimated, false);
  assert.equal(measured.speed, 0.8);
  const profile = { 'llm|int4|1': { speed: 0.6 }, 'diffusion|fp16|1': { speed: 1.4 } };
  const mixed = E.providerEarnings({ hardwareKey: 'rtx-4090', profile, mix: { 'llm|int4|1': 0.5, 'diffusion|fp16|1': 0.5 } });
  assert.equal(mixed.source, 'measured');
  assert.equal(mixed.speed, 1);
  assert.equal(E.providerEarnings({ hardwareKey: 'unknown' }).speed, 0, 'an unknown card is never guessed');
});

test('earnings are net of electricity; a losing card is a loss and not viable', () => {
  const k2200 = E.providerEarnings({ hardwareKey: 'quadro-k2200', kwhPriceUsd: 0.3 });
  assert.equal(k2200.profitable, false);
  assert.equal(k2200.viable, false);
  const r5090 = E.providerEarnings({ hardwareKey: 'rtx-5090', kwhPriceUsd: 0.3 });
  assert.equal(r5090.profitable, true);
  assert.equal(r5090.viable, true);
});

test('v1.2: break-even does not depend on utilization, and idle power is counted', () => {
  const full = E.providerEarnings({ hardwareKey: 'rtx-4090', utilization: 1 });
  const idle = E.providerEarnings({ hardwareKey: 'rtx-4090', utilization: 0 });
  assert.equal(idle.breakEvenKwhUsd, full.breakEvenKwhUsd);
  assert.ok(full.breakEvenKwhUsd > 0.5);
  assert.ok(idle.energyPerHourUsd > 0, 'a machine on for the network but idle still draws power');
  assert.equal(E.providerEarnings({ hardwareKey: 'rtx-4090', utilization: 0, idleWatts: 0 }).energyPerHourUsd, 0);
});

test('v1.2: only contributors are payable; hosted and owner machines are internal cost', () => {
  assert.equal(E.providerEarnings({ hardwareKey: 'rtx-4090', operator: 'hosted' }).payable, false);
  assert.equal(E.providerEarnings({ hardwareKey: 'rtx-4090', operator: 'hosted' }).heldBackShare, 0);
  assert.equal(E.providerEarnings({ hardwareKey: 'rtx-4090', operator: 'contributor' }).payable, true);
});

/* ---------- devices ---------- */

test('speed is kept per workload class, precision and batch, never pooled', () => {
  const p = E.speedProfile([
    { kind: 'llm', precision: 'int4', batch: 1, ncu: 10, wallSeconds: 10 },
    { kind: 'llm', precision: 'int4', batch: 16, ncu: 40, wallSeconds: 10 },
    { kind: 'diffusion', precision: 'fp16', batch: 1, ncu: 25, wallSeconds: 10 },
    { kind: 'diffusion', precision: 'fp16', batch: 1, ncu: 999, wallSeconds: 1, verified: false }
  ]);
  assert.deepEqual(Object.keys(p).sort(), ['diffusion|fp16|1', 'llm|int4|1', 'llm|int4|8-31']);
  assert.equal(p['llm|int4|8-31'].speed, 4);
  const key = E.benchmarkKey({ kind: 'llm', precision: 'int4', batch: 16 });
  assert.equal(E.plausibility({ ncu: 50, wallSeconds: 10, profile: p, key }).plausible, true);
  assert.equal(E.plausibility({ ncu: 50, wallSeconds: 10, profile: p, key: 'llm|int4|1' }).plausible, false);
  assert.equal(E.isBenchmarked(p, 'render|fp16|1'), false);
});

test('a claimed speed beyond physics is flagged; an honest one is not; ceilings never set pay', () => {
  const ceil = E.ceilingNcuPerSecond('rtx-3060', 'compute');
  assert.equal(E.plausibility({ ncu: ceil * 10, wallSeconds: 10, hardwareKey: 'rtx-3060', bound: 'compute' }).plausible, true);
  assert.equal(E.plausibility({ ncu: ceil * 20, wallSeconds: 10, hardwareKey: 'rtx-3060', bound: 'compute' }).plausible, false);
  assert.equal(E.plausibility({ ncu: 100, wallSeconds: 10, hardwareKey: 'unknown-card' }).ceiling, null);
});

test('v1.2: Core\'s GPU names map to the table, and an unmapped card is never guessed', () => {
  assert.equal(E.hardwareKeyFor('NVIDIA GeForce RTX 4090'), 'rtx-4090');
  assert.equal(E.hardwareKeyFor('NVIDIA A100-SXM4-80GB'), 'a100-80gb');
  assert.equal(E.hardwareKeyFor('Apple M4 Max'), 'apple-m4-max');
  assert.equal(E.hardwareKeyFor('NVIDIA GeForce RTX 5070 Ti'), null);
  assert.equal(E.hardwareKeyFor('AMD Radeon RX 7900 XTX'), null);
  assert.equal(E.hardwareKeyFor('NVIDIA GeForce RTX 3090 Ti'), null, 'a Ti is a different card');
});

/* ---------- trust ---------- */

test('v1.2: a job on a benchmark key the device was never measured on is audited at 100%', () => {
  const r = E.auditRate({ ...TRUSTED, benchmarked: false, reputation: 1, jobPayoutMicroUsd: 100, heldBackMicroUsd: 1e6 });
  assert.equal(r.rate, 1);
  assert.match(r.reason, /unbenchmarked/);
  assert.equal(E.auditRate({ ...TRUSTED, reputation: 1 }).rate, E.POLICY.audit.base);
  assert.equal(E.auditRate({ verifiedJobs: 500, verifiedNcu: 1e6, reputation: 1 }).rate, 1, 'benchmarked must be stated, never assumed');
});

test('v1.2: reputation weighs verified value: twenty penny jobs buy almost nothing', () => {
  const penny = E.passValue(Array(20).fill(0.05));
  assert.ok(E.reputation({ passValue: penny }) < 0.52, 'penny jobs: ' + E.reputation({ passValue: penny }));
  const real = E.passValue(Array(20).fill(600));
  assert.ok(E.reputation({ passValue: real }) > 0.9);
  assert.ok(E.reputation({ passValue: 100, fails: 1 }) < E.reputation({ passValue: 100 }) - 0.07);
});

test('v1.2: probation needs both enough jobs and enough verified value', () => {
  assert.equal(E.auditRate({ benchmarked: true, verifiedJobs: 500, verifiedNcu: 10, reputation: 1 }).rate, 1);
  assert.equal(E.auditRate({ benchmarked: true, verifiedJobs: 5, verifiedNcu: 1e6, reputation: 1 }).rate, 1);
  assert.equal(E.auditRate({ benchmarked: true, verifiedJobs: 4, verifiedNcu: 10, reputation: 1, operator: 'hosted' }).rate, E.POLICY.audit.base, 'McCluster-hosted machines skip probation but are still sampled');
});

test('v1.2: the deterrence floor counts everything in flight, so a burst of leases raises the audit rate', () => {
  const one = E.auditRate({ ...TRUSTED, reputation: 1, jobPayoutMicroUsd: 1000, heldBackMicroUsd: 200000 });
  const burst = E.auditRate({ ...TRUSTED, reputation: 1, jobPayoutMicroUsd: 1000, inFlightMicroUsd: 24000, heldBackMicroUsd: 200000 });
  assert.ok(burst.rate > one.rate);
  assert.equal(burst.exposureMicroUsd, 25000);
  const limit = E.exposureLimit({ heldBackMicroUsd: 200000, targetRate: E.POLICY.audit.base });
  assert.ok(E.auditRate({ ...TRUSTED, reputation: 1, jobPayoutMicroUsd: limit, heldBackMicroUsd: 200000 }).rate <= E.POLICY.audit.base + 1e-4);
});

test('the audit rate is a probability; at the engine\'s own rate, faking everything in flight loses money', () => {
  for (const r of [0, 0.5, 1]) for (const e of [100, 1000, 50000]) for (const inflight of [0, 10000, 1e6]) for (const L of [0, 1000, 1e6]) {
    const a = E.auditRate({ ...TRUSTED, reputation: r, jobPayoutMicroUsd: e, inFlightMicroUsd: inflight, heldBackMicroUsd: L });
    assert.ok(a.rate >= 0 && a.rate <= 1);
    assert.ok(E.cheatValue({ rate: a.rate, jobPayoutMicroUsd: e, inFlightMicroUsd: inflight, heldBackMicroUsd: L }) <= 0, JSON.stringify({ r, e, inflight, L, rate: a.rate }));
  }
});

test('catch probability compounds; holdback falls as trust rises', () => {
  assert.ok(E.catchProbability(0.05, 60) > 0.95);
  assert.equal(E.holdbackFraction(0), E.POLICY.holdback.max);
  assert.equal(E.holdbackFraction(1), E.POLICY.holdback.min);
});

test('v1.2: an auditor is independent of the provider it checks', () => {
  const provider = { ownerId: 'o1', payoutId: 'p1', asn: 7922, subnet24: '10.0.1', deviceId: 'd1' };
  assert.equal(E.auditorEligible({ provider, auditor: { ownerId: 'o2', payoutId: 'p2', asn: 3320, subnet24: '10.0.9', deviceId: 'd9' } }).eligible, true);
  for (const k of Object.keys(provider)) {
    const auditor = { ownerId: 'o2', payoutId: 'p2', asn: 3320, subnet24: '10.0.9', deviceId: 'd9', [k]: provider[k] };
    assert.equal(E.auditorEligible({ provider, auditor }).eligible, false, k);
  }
});

test('v1.2: confidential data never reaches an independent contributor\'s machine', () => {
  assert.equal(E.routeAllowed({ operator: 'contributor' }), false, 'confidential is the default');
  assert.equal(E.routeAllowed({ dataPolicy: 'confidential', operator: 'hosted' }), true);
  assert.equal(E.routeAllowed({ dataPolicy: 'public', operator: 'contributor' }), true);
  assert.equal(E.routeAllowed({ dataPolicy: '__proto__', operator: 'contributor' }), false);
});

test('a likelihood audit is a provisional screen, never conclusive', () => {
  assert.equal(E.VERIFICATION.llm.conclusive, false);
  assert.match(E.VERIFICATION.llm.method, /re-runs/);
  for (const k of Object.keys(E.WORKLOADS)) assert.ok(E.VERIFICATION[k]?.method && E.VERIFICATION[k]?.threshold, k);
});

/* ---------- settlement ---------- */

const q = () => E.quote({ kind: 'llm', quantities: LLM, gbMoved: 0.2 });
const sum0 = (entries) => entries.reduce((a, e) => a + e.amount, 0);

test('settlement balances; a contributor\'s pay splits into available and held back', () => {
  const s = E.settle({ jobId: 'j1', quoteResult: q(), holdback: 0.3 });
  assert.equal(sum0(s.entries), 0);
  const held = s.entries.find(e => e.account === 'provider:held').amount, avail = s.entries.find(e => e.account === 'provider:available').amount;
  assert.equal(held + avail, q().lines.provider);
  assert.equal(s.live, false);
});

test('v1.2: hosted and owner machines settle to an internal cost line, nothing payable or held', () => {
  for (const operator of ['hosted', 'owner']) {
    const s = E.settle({ jobId: 'j', quoteResult: q(), operator });
    assert.equal(sum0(s.entries), 0);
    assert.ok(s.entries.some(e => e.account === 'cost:' + operator));
    assert.ok(!s.entries.some(e => e.account.startsWith('provider:')));
  }
});

test('v1.2: a job that fails before settlement is voided: nothing posted, credits released', () => {
  const v = E.voidJob({ jobId: 'j', quoteResult: q() });
  assert.deepEqual(v.entries, []);
  assert.equal(v.releaseCredits, q().credits);
});

test('v1.2: a settled job that fails an audit is clawed back exactly and forfeits held-back pay', () => {
  const s = E.settle({ jobId: 'j', quoteResult: q(), holdback: 0.3 });
  const c = E.clawback({ jobId: 'j', settlement: s, forfeitHeldMicroUsd: 5000 });
  assert.equal(sum0(c.entries), 0);
  const net = {};
  for (const e of [...s.entries, ...c.entries]) net[e.account] = (net[e.account] || 0) + e.amount;
  assert.equal(net.customer, 0, 'the customer is made whole');
  assert.equal(net['provider:held'], -5000);
  assert.equal(net.reserve, 5000, 'the forfeit goes to the reserve');
  assert.throws(() => E.clawback({ jobId: 'j', settlement: E.voidJob({ jobId: 'j' }) }), /settled/);
});

test('v1.2: auditors are paid from the verification pool', () => {
  const p = E.payAuditor({ auditId: 'a1', amountMicroUsd: 40 });
  assert.equal(sum0(p.entries), 0);
  assert.equal(p.entries.find(e => e.account === 'verification:pool').amount, -40);
});

test('no silent subsidy: a job that costs more than it charged needs approval', () => {
  const r = q();
  assert.equal(E.realized({ quoteResult: r, actualCostMicroUsd: r.costMicroUsd }).requiresApproval, false);
  assert.equal(E.realized({ quoteResult: r, actualCostMicroUsd: r.microUsd + 1 }).requiresApproval, true);
});

/* ---------- v1.3: owning the hardware is the credit ---------- */

const ORG = 'org-keith';
const NODE = { id: 'n1', org_id: ORG, state: 'online', labels: { trust: 'owned', enrolled_trust: 'owned' } };

test('v1.3: work on your own enrolled device costs nothing and is never metered, however big', () => {
  for (const quantities of [LLM, { paramsB: 405, tokensIn: 1e6, tokensOut: 1e6 }]) {
    const r = E.quote({ kind: 'llm', quantities, gbMoved: 50, gbHours: 1000, utilization: 1, operator: 'self' });
    assert.equal(r.credits, 0, 'no minimum charge either');
    assert.equal(r.microUsd, 0);
    assert.equal(r.metered, false);
    assert.equal(r.unlimited, true);
    assert.ok(Object.values(r.lines).every(v => v === 0));
    assert.ok(r.work.ncu > 0, 'the work is still counted for the owner');
    assert.equal(r.work.ncu, E.workNcu('llm', quantities).ncu);
  }
});

test('v1.3: ownership comes from enrollment, never from the caller', () => {
  assert.equal(E.ownsDevice({ customerOrgId: ORG, node: NODE }), true);
  assert.equal(E.operatorFor({ customerOrgId: ORG, node: NODE }), 'self');
  assert.equal(E.ownsDevice({ customerOrgId: 'org-other', node: NODE }), false, 'someone else\'s device');
  assert.equal(E.ownsDevice({ customerOrgId: ORG, node: { ...NODE, labels: { trust: 'owned' } } }), false, 'not enrolled as owned');
  assert.equal(E.ownsDevice({ customerOrgId: ORG, node: { ...NODE, labels: null } }), false);
  for (const state of ['revoked', 'quarantined', 'REVOKED']) assert.equal(E.ownsDevice({ customerOrgId: ORG, node: { ...NODE, state } }), false, state);
  assert.equal(E.ownsDevice({ customerOrgId: '', node: NODE }), false);
  assert.equal(E.ownsDevice({ customerOrgId: ORG }), false);
  assert.equal(E.operatorFor({ customerOrgId: 'org-other', node: NODE }), 'contributor', 'strictest by default');
  assert.equal(E.operatorFor({ customerOrgId: 'org-other', node: NODE, otherwise: 'hosted' }), 'hosted');
  assert.equal(E.operatorFor({ customerOrgId: 'org-other', node: NODE, otherwise: 'self' }), 'contributor', 'the scheduler can never declare self');
});

test('v1.3: an owned job settles with no money moving, and a priced job can never settle as owned', () => {
  const owned = E.quote({ kind: 'llm', quantities: LLM, operator: 'self' });
  const s = E.settle({ jobId: 'own-1', quoteResult: owned, operator: 'self' });
  assert.deepEqual(s.entries, []);
  assert.equal(s.balanced, true);
  assert.equal(s.outcome, 'owned');
  assert.equal(s.usageNcu, owned.work.ncu);
  assert.throws(() => E.settle({ jobId: 'x', quoteResult: q(), operator: 'self' }), /disagree/, 'a paid job cannot be zeroed');
  assert.throws(() => E.settle({ jobId: 'x', quoteResult: owned, operator: 'contributor' }), /disagree/, 'an owned job pays nobody');
  assert.throws(() => E.clawback({ jobId: 'own-1', settlement: s }), /settled/, 'nothing to claw back');
  const rc = E.receipt({ quoteId: 'q', settlementId: 's', leaseId: 'local-1', quoteResult: owned, settlement: s, measuredNcu: owned.work.ncu });
  assert.equal(rc.credits, 0);
  assert.equal(rc.price_micro_usd, 0);
  assert.equal(rc.outcome, 'owned');
});

test('v1.3: your own hardware is never audited, paid as an auditor, or kept from your own data', () => {
  assert.equal(E.auditRate({ operator: 'self', benchmarked: false }).rate, 0);
  assert.throws(() => E.payAuditor({ auditId: 'a', amountMicroUsd: 10, operator: 'self' }), /never an auditor/);
  assert.equal(E.routeAllowed({ dataPolicy: 'confidential', operator: 'self' }), true);
  assert.equal(E.routeAllowed({ operator: 'contributor' }), false, 'confidential still never reaches a stranger');
  assert.equal(E.OPERATORS.self.payable, false);
  assert.equal(E.OPERATORS.self.metered, false);
  for (const k of ['hosted', 'owner', 'contributor']) assert.equal(E.OPERATORS[k].metered, true, k);
});

test('v1.3: every other operator still prices exactly as before', () => {
  for (const operator of [undefined, 'hosted', 'owner', 'contributor']) {
    const r = E.quote({ kind: 'llm', quantities: LLM, gbMoved: 0.2, operator });
    assert.deepEqual(r.lines, q().lines, String(operator));
    assert.ok(r.credits >= 1);
  }
});

/* ---------- versioning ---------- */

test('every quote and receipt carries all five versions, a quote id, a settlement id and one key per attempt', () => {
  const r = q();
  for (const k of ['engine', 'pricing', 'referenceDevice', 'benchmark', 'auditPolicy']) assert.ok(r.versions[k], k);
  const s = E.settle({ jobId: 'lease-1', quoteResult: r });
  const rc = E.receipt({ quoteId: 'q_1', settlementId: 's_1', leaseId: 'lease-1', attempt: 2, quoteResult: r, settlement: s, measuredNcu: r.work.ncu, benchmark: 'llm|int4|1' });
  for (const k of ['engine_version', 'pricing_version', 'reference_device_version', 'benchmark_version', 'audit_policy_version', 'quote_id', 'settlement_id']) assert.ok(rc[k], k);
  assert.equal(rc.idempotency_key, 'lease-1:2');
  assert.equal(rc.credits, r.credits);
  assert.equal(rc.live, false);
  assert.throws(() => E.receipt({ settlementId: 's', leaseId: 'l', quoteResult: r, settlement: s }), /quote_id/);
  const old = { ...r, versions: { ...E.VERSIONS, pricing: 'pricing/2026-01-01' } };
  assert.equal(E.receipt({ quoteId: 'q', settlementId: 's', leaseId: 'l', quoteResult: old, settlement: E.settle({ jobId: 'l', quoteResult: old }) }).pricing_version, 'pricing/2026-01-01');
});
