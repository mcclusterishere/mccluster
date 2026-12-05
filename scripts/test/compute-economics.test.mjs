/* ComputeOS economics v1: the properties the money depends on, not just sample numbers.
   js/compute/economics.mjs; spec docs/control-plane/COMPUTEOS-ECONOMICS.md. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../../js/compute/economics.mjs';

const LLM = { paramsB: 8, bits: 4, tokensIn: 500, tokensOut: 1000 };

test('NCU is hardware-independent: the same job is the same work whoever runs it', () => {
  const a = E.workNcu('llm', LLM), b = E.workNcu('llm', { ...LLM });
  assert.equal(a.ncu, b.ncu);
  /* nothing about the device enters the work function */
  for (const k of Object.keys(E.WORKLOADS)) assert.ok(!E.WORKLOADS[k].fields.some(f => /gpu|device|seconds$/i.test(f) && f !== 'audioSeconds' && f !== 'referenceSeconds'), k);
});

test('the reference device does one NCU per second, by definition', () => {
  const oneSecondOfCompute = E.workNcu('generic', { flops: E.REFERENCE.flopsPerSecond });
  const oneSecondOfMemory = E.workNcu('generic', { bytes: E.REFERENCE.bytesPerSecond });
  assert.equal(oneSecondOfCompute.ncu, 1);
  assert.equal(oneSecondOfMemory.ncu, 1);
  assert.equal(E.estimatedSpeed('rtx-4090'), 1);
});

test('roofline: a phase costs its slower limit, and work scales linearly with output', () => {
  const one = E.workNcu('llm', { paramsB: 8, tokensOut: 100 }), two = E.workNcu('llm', { paramsB: 8, tokensOut: 200 });
  assert.equal(one.bound, 'memory', 'single-stream decode reads every weight per token');
  assert.ok(Math.abs(two.ncu - 2 * one.ncu) / one.ncu < 0.02);
  assert.equal(E.workNcu('training', { paramsB: 1, tokens: 1e6 }).bound, 'compute');
});

test('batching lowers a request\'s share of weight traffic, never raises it', () => {
  const solo = E.workNcu('llm', LLM).ncu, batched = E.workNcu('llm', { ...LLM, batch: 16 }).ncu;
  assert.ok(batched < solo);
  assert.equal(E.workNcu('llm', { ...LLM, batch: 0 }).ncu, solo, 'a nonsense batch reads as one');
});

test('a quote\'s lines add up to its price exactly, in micro-dollars', () => {
  for (const [kind, q] of [['llm', LLM], ['diffusion', { paramsB: 2.6, megapixels: 1, steps: 30 }], ['transcription', { paramsB: 1.55, audioSeconds: 600 }], ['training', { paramsB: 1, tokens: 1e7 }]]) {
    for (const extra of [{}, { gbMoved: 1.3, gbHours: 7 }, { utilization: 0.95 }, { auditRate: 0.4 }]) {
      const r = E.quote({ kind, quantities: q, ...extra });
      const total = Object.values(r.lines).reduce((a, v) => a + v, 0);
      assert.equal(total, r.microUsd, kind + ' ' + JSON.stringify(extra));
      for (const v of Object.values(r.lines)) assert.ok(Number.isInteger(v));
      assert.ok(r.lines.margin >= 0);
    }
  }
});

test('default policy lands near the 60/30/10 split', () => {
  const r = E.quote({ kind: 'llm', quantities: LLM });
  assert.ok(r.split.provider > 0.55 && r.split.provider < 0.62, 'provider ' + r.split.provider);
  assert.ok(r.split.margin > 0.27 && r.split.margin < 0.33, 'margin ' + r.split.margin);
  assert.ok(r.split.reserve > 0.07 && r.split.reserve < 0.11, 'reserve ' + r.split.reserve);
});

test('surge is bounded and providers share it', () => {
  assert.equal(E.surgeMultiplier(0.5), 1);
  assert.equal(E.surgeMultiplier(1), 1 + E.POLICY.surge.strength);
  assert.equal(E.surgeMultiplier(7), 1 + E.POLICY.surge.strength);
  const calm = E.quote({ kind: 'llm', quantities: LLM, utilization: 0.2 }), busy = E.quote({ kind: 'llm', quantities: LLM, utilization: 1 });
  assert.ok(busy.lines.provider > calm.lines.provider);
});

test('earnings are net of the owner\'s electricity, and a losing card is called a loss', () => {
  const k2200 = E.providerEarnings({ hardwareKey: 'quadro-k2200', kwhPriceUsd: 0.3 });
  assert.equal(k2200.profitable, false);
  assert.ok(k2200.netPerHourUsd < 0);
  const r5090 = E.providerEarnings({ hardwareKey: 'rtx-5090', kwhPriceUsd: 0.3 });
  assert.equal(r5090.profitable, true);
  assert.ok(r5090.breakEvenKwhUsd > 0.3);
  assert.equal(E.providerEarnings({ hardwareKey: 'rtx-4090', utilization: 0 }).netPerHourUsd, 0);
});

test('a claimed speed beyond the hardware\'s physics is flagged; an honest one is not', () => {
  const ceil = E.ceilingNcuPerSecond('rtx-3060', 'compute');
  assert.equal(E.plausibility({ ncu: ceil * 10, wallSeconds: 10, hardwareKey: 'rtx-3060', bound: 'compute' }).plausible, true);
  assert.equal(E.plausibility({ ncu: ceil * 20, wallSeconds: 10, hardwareKey: 'rtx-3060', bound: 'compute' }).plausible, false);
  assert.equal(E.plausibility({ ncu: 100, wallSeconds: 10, benchmarkSpeed: 2 }).plausible, false, 'five times its own benchmark');
  assert.equal(E.plausibility({ ncu: 100, wallSeconds: 10, hardwareKey: 'unknown-card' }).ceiling, null);
});

test('measured speed counts only verified runs, over server-observed time', () => {
  assert.equal(E.measuredSpeed([{ ncu: 10, wallSeconds: 10 }, { ncu: 999, wallSeconds: 1, verified: false }]), 1);
  assert.equal(E.measuredSpeed([]), 0);
});

test('reputation: a failed audit weighs ten passes', () => {
  assert.equal(E.reputation({}), 0.5);
  assert.ok(E.reputation({ passes: 100 }) > 0.95);
  assert.ok(E.reputation({ passes: 100, fails: 1 }) < E.reputation({ passes: 100 }) - 0.07);
});

test('audits: everything in probation and after a failure; never below the deterrence floor', () => {
  assert.equal(E.auditRate({ verifiedJobs: 3 }).rate, 1);
  assert.equal(E.auditRate({ verifiedJobs: 500, reputation: 1, jobsSinceFailure: 4 }).rate, 1);
  const trusted = E.auditRate({ verifiedJobs: 500, reputation: 1, jobPayoutMicroUsd: 1000, heldBackMicroUsd: 1e6 });
  assert.equal(trusted.rate, E.POLICY.audit.base);
  /* little held back against a big job: the floor rises above trust */
  const exposed = E.auditRate({ verifiedJobs: 500, reputation: 1, jobPayoutMicroUsd: 50000, heldBackMicroUsd: 100000 });
  assert.ok(exposed.rate > trusted.rate && exposed.reason.startsWith('deterrence'));
});

test('at the engine\'s own audit rate, faking a job always loses money', () => {
  for (const r of [0, 0.3, 0.6, 0.9, 1]) for (const e of [100, 1000, 50000]) for (const L of [0, 1000, 1e6]) {
    const rate = E.auditRate({ verifiedJobs: 500, reputation: r, jobPayoutMicroUsd: e, heldBackMicroUsd: L }).rate;
    /* with nothing at stake (L = 0) only a full audit deters; the floor makes it 1 */
    assert.ok(E.cheatValue({ rate, jobPayoutMicroUsd: e, heldBackMicroUsd: L }) <= 0, JSON.stringify({ r, e, L, rate }));
  }
});

test('catch probability compounds: 5% audits catch 60 fakes ~95% of the time', () => {
  assert.ok(E.catchProbability(0.05, 60) > 0.95);
  assert.equal(E.catchProbability(1, 1), 1);
  assert.equal(E.catchProbability(0.5, 0), 0);
});

test('holdback falls as trust rises', () => {
  assert.equal(E.holdbackFraction(0), E.POLICY.holdback.max);
  assert.equal(E.holdbackFraction(1), E.POLICY.holdback.min);
});

test('settlement is double entry: every job balances to zero, a failed audit refunds the customer', () => {
  const q = E.quote({ kind: 'llm', quantities: LLM, gbMoved: 0.2 });
  const ok = E.settle({ jobId: 'j1', quoteResult: q, holdback: 0.3 });
  assert.equal(ok.entries.reduce((a, e) => a + e.amount, 0), 0);
  const held = ok.entries.find(e => e.account === 'provider:held').amount, avail = ok.entries.find(e => e.account === 'provider:available').amount;
  assert.equal(held + avail, q.lines.provider);
  const failed = E.settle({ jobId: 'j2', quoteResult: q, auditPassed: false });
  assert.equal(failed.entries.find(e => e.account === 'customer').amount, q.microUsd);
});

test('credits are the platform\'s existing credit: 1,000 MCC = $1', () => {
  assert.equal(E.POLICY.microUsdPerMcc, 1000);
  const r = E.quote({ kind: 'llm', quantities: LLM });
  assert.equal(r.mcc, r.microUsd / 1000);
});

test('every workload names how its results are checked', () => {
  for (const k of Object.keys(E.WORKLOADS)) assert.ok(E.VERIFICATION[k]?.method && E.VERIFICATION[k]?.threshold, k);
});

/* ---------- v1.1 review (owner, 2026-12-05) ---------- */

test('v1.1: the audit rate is a probability, capped at 1, however little is held back', () => {
  for (const e of [1, 1000, 1e6]) for (const L of [0, 1, e / 10]) {
    const { rate, deterrenceFloor } = E.auditRate({ verifiedJobs: 500, reputation: 0.9, jobPayoutMicroUsd: e, heldBackMicroUsd: L });
    assert.ok(rate >= 0 && rate <= 1, JSON.stringify({ e, L, rate }));
    assert.ok(deterrenceFloor <= 1);
  }
});

test('v1.1: batching amortises weight reads in the prompt phase too, not only in generation', () => {
  const q = { paramsB: 70, bits: 4, tokensIn: 4000, tokensOut: 1 };
  const solo = E.workNcu('llm', q).phases[0], batched = E.workNcu('llm', { ...q, batch: 8 }).phases[0];
  assert.equal(batched.bytes, solo.bytes / 8);
  assert.equal(batched.flops, solo.flops, 'the prompt\'s own FLOPs are not shared');
});

test('v1.1: a likelihood audit is a provisional screen, never conclusive proof of the model', () => {
  const v = E.VERIFICATION.llm;
  assert.equal(v.conclusive, false);
  assert.equal(v.provisional, true);
  assert.match(v.method, /re-runs/);
  assert.match(v.method, /canaries/);
  assert.match(v.threshold, /^provisional/);
});

test('v1.1: speed is kept per workload class, precision and batch, never pooled', () => {
  const runs = [
    { kind: 'llm', precision: 'int4', batch: 1, ncu: 10, wallSeconds: 10 },
    { kind: 'llm', precision: 'int4', batch: 16, ncu: 40, wallSeconds: 10 },
    { kind: 'diffusion', precision: 'fp16', batch: 1, ncu: 25, wallSeconds: 10 },
    { kind: 'diffusion', precision: 'fp16', batch: 1, ncu: 999, wallSeconds: 1, verified: false }
  ];
  const p = E.speedProfile(runs);
  assert.deepEqual(Object.keys(p).sort(), ['diffusion|fp16|1', 'llm|int4|1', 'llm|int4|8-31']);
  assert.equal(p['llm|int4|1'].speed, 1);
  assert.equal(p['llm|int4|8-31'].speed, 4);
  assert.equal(p['diffusion|fp16|1'].speed, 2.5);
  /* a job is judged against its own key: fast for single-stream decode is normal for batched decode */
  const key = E.benchmarkKey({ kind: 'llm', precision: 'int4', batch: 16 });
  assert.equal(E.plausibility({ ncu: 50, wallSeconds: 10, profile: p, key }).plausible, true);
  assert.equal(E.plausibility({ ncu: 50, wallSeconds: 10, profile: p, key: 'llm|int4|1' }).plausible, false);
  assert.equal(E.batchBucket(0), '1');
  assert.equal(E.batchBucket(64), '32+');
});

test('v1.1: every quote and receipt carries all five versions, a quote id and a settlement id', () => {
  const q = E.quote({ kind: 'llm', quantities: LLM });
  for (const k of ['engine', 'pricing', 'referenceDevice', 'benchmark', 'auditPolicy']) assert.ok(q.versions[k], k);
  const s = E.settle({ jobId: 'lease-1', quoteResult: q, holdback: 0.3 });
  const r = E.receipt({ quoteId: 'q_1', settlementId: 's_1', leaseId: 'lease-1', attempt: 2, quoteResult: q, settlement: s, measuredNcu: q.work.ncu, benchmark: 'llm|int4|1' });
  for (const k of ['engine_version', 'pricing_version', 'reference_device_version', 'benchmark_version', 'audit_policy_version', 'quote_id', 'settlement_id'])
    assert.ok(r[k], k);
  assert.equal(r.idempotency_key, 'lease-1:2');
  assert.equal(r.entries.reduce((a, e) => a + e.amount, 0), 0);
  assert.throws(() => E.receipt({ settlementId: 's', leaseId: 'l', quoteResult: q, settlement: s }), /quote_id/);
  assert.throws(() => E.receipt({ quoteId: 'q', settlementId: 's', leaseId: 'l', quoteResult: q, settlement: { balanced: false } }), /balanced/);
});

test('v1.1: a receipt keeps the versions it was priced with, even after the defaults change', () => {
  const old = { ...E.quote({ kind: 'llm', quantities: LLM }), versions: { ...E.VERSIONS, pricing: 'pricing/2026-01-01' } };
  const r = E.receipt({ quoteId: 'q', settlementId: 's', leaseId: 'l', quoteResult: old, settlement: E.settle({ jobId: 'l', quoteResult: old }) });
  assert.equal(r.pricing_version, 'pricing/2026-01-01');
});
