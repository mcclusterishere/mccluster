/* McCLUSTER COMPUTEOS · COMPUTE ECONOMICS v1 — one engine, two callers.

   The Worker (`workers/mccluster/src/compute/`) prices, settles and audits with it; Control's Compute app draws
   the same numbers with it. There is no second copy of this math anywhere. Pure functions, no I/O, no clock, no
   randomness: every answer is reproducible from its inputs, so a receipt can be recomputed by anyone.
   The spec, with the reasoning behind every constant: docs/control-plane/COMPUTEOS-ECONOMICS.md.

   THE THREE IDEAS
   1. Pay for verified useful work, never for claimed time. A job's size is measured in NCU (normalized compute
      units): 1 NCU = one second of the McCluster reference device's work. A job's NCU comes from what it actually
      produced (tokens, megapixel-steps, audio seconds…), through a roofline model of its FLOPs and bytes, so it
      is the same number whichever machine ran it. A slow card takes longer and earns the same per job; it cannot
      earn more by saying it worked longer.
   2. Price is itemised, not a mystery margin: provider pay + verification + network + storage, then a stated
      reserve and a stated platform margin. Every receipt shows the split.
   3. Cheating has negative expected value. Audits re-run a random share of jobs (or score them for likelihood,
      for language models); a failed audit forfeits held-back earnings. The audit rate is set so that, for every
      provider, (chance of audit × what they lose) > (chance of escape × what one fake job pays).

   UNITS. Money is integer micro-dollars (µ$, 1 µ$ = $0.000001) in every ledger line. MCC (McCluster Compute
   Credits) are the credits the platform already sells: 1,000 MCC = $1, so 1 MCC = 1,000 µ$, exactly as
   compute_credits_for_microusd counts them (supabase/migrations/20260913032256). Prepaid service credits: not a
   token, not tradable, not an investment. */

export const VERSION = 'computeos-economics/v1.1';

/* ECONOMIC VERSIONING (owner, 2026-12-05: mandatory). Every quote and every receipt carries all five, so a later
   change to any rule never rewrites what a contributor earned or a customer was charged. Bump the one that
   changed: pricing for POLICY's money constants, reference device for REFERENCE or CALIBRATION, benchmark for how
   speed is measured, audit policy for reputation, holdback, audit rate or VERIFICATION. */
export const VERSIONS = Object.freeze({
  engine: VERSION,
  pricing: 'pricing/2026-12-05-provisional',
  referenceDevice: 'MRD-1',
  benchmark: 'benchmark/v1-per-class',
  auditPolicy: 'audit/v1.1'
});

/* ---------- 1. THE REFERENCE DEVICE ----------
   The McCluster Reference Device (MRD) is defined by two sustained rates, not by a product name, so the unit
   never drifts when a card is discontinued: 82.6 TFLOP/s of dense half-precision tensor work and 705.6 GB/s of
   memory traffic. (They are what an RTX 4090 sustains in practice, ~50% of its FP32-accumulate tensor peak and
   ~70% of its 1008 GB/s bandwidth; that is where the numbers came from, not what they mean.) */
export const REFERENCE = Object.freeze({
  name: 'McCluster Reference Device (MRD-1)',
  flopsPerSecond: 82.6e12,
  bytesPerSecond: 705.6e9
});

/* ---------- 2. KNOWN HARDWARE (CEILINGS, NOT RATES) ----------
   Public spec-sheet peaks: dense FP16 tensor TFLOP/s (or FP32 where a card has no tensor cores), memory GB/s,
   memory GB and board power W. They are used for one thing: the fastest a device could possibly be, so a claimed
   speed above it is flagged. They are generous on purpose (peaks, not sustained) so an honest card is never
   flagged; what a device earns comes from its own measured benchmark, never from this table. An unknown device
   simply has no ceiling and stays in probation longer. Values marked approx should be confirmed against the
   vendor's sheet before they decide anything on their own. */
export const HARDWARE = Object.freeze({
  'rtx-5090':     { label: 'NVIDIA RTX 5090',          tflops: 419,  gbps: 1792, vramGb: 32,  watts: 575 },
  'rtx-4090':     { label: 'NVIDIA RTX 4090',          tflops: 330,  gbps: 1008, vramGb: 24,  watts: 450 },
  'rtx-4080':     { label: 'NVIDIA RTX 4080',          tflops: 195,  gbps: 717,  vramGb: 16,  watts: 320 },
  'rtx-3090':     { label: 'NVIDIA RTX 3090',          tflops: 142,  gbps: 936,  vramGb: 24,  watts: 350 },
  'rtx-3080':     { label: 'NVIDIA RTX 3080 (10 GB)',  tflops: 119,  gbps: 760,  vramGb: 10,  watts: 320 },
  'rtx-3060':     { label: 'NVIDIA RTX 3060 (12 GB)',  tflops: 51,   gbps: 360,  vramGb: 12,  watts: 170 },
  'a100-80gb':    { label: 'NVIDIA A100 80 GB',        tflops: 312,  gbps: 2039, vramGb: 80,  watts: 400 },
  'h100-sxm':     { label: 'NVIDIA H100 SXM',          tflops: 989,  gbps: 3350, vramGb: 80,  watts: 700 },
  'l4':           { label: 'NVIDIA L4',                tflops: 121,  gbps: 300,  vramGb: 24,  watts: 72 },
  't4':           { label: 'NVIDIA T4',                tflops: 65,   gbps: 320,  vramGb: 16,  watts: 70 },
  'quadro-k2200': { label: 'NVIDIA Quadro K2200',      tflops: 1.4,  gbps: 80,   vramGb: 4,   watts: 68 },
  'apple-m4-max': { label: 'Apple M4 Max (40-core GPU)', tflops: 34, gbps: 546,  vramGb: 128, watts: 120, approx: true }
});

/* ---------- 3. WORK: WHAT A JOB COSTS, IN NCU ----------
   Roofline: a phase takes as long as its slower limit, compute or memory.
       t_ref(phase) = max( FLOPs / F_ref , bytes / B_ref )          NCU(job) = Σ t_ref(phase)
   Language models have two phases with different limits: the prompt is read in one compute-bound pass
   (2·N FLOPs per token); each generated token reads every weight once (N·bits/8 bytes), which on one stream is
   memory-bound. Image and audio models are calibrated: the measured reference seconds for a known model and size,
   scaled by parameters, pixels, steps or seconds. Every quantity is something the result itself proves (the
   tokens are in the output, the image has its pixels), never something a provider reports about itself. */
const B = 1e9;

function phase(flops, bytes) {
  const tc = flops / REFERENCE.flopsPerSecond, tm = bytes / REFERENCE.bytesPerSecond;
  return { ncu: Math.max(tc, tm), flops, bytes, bound: tc >= tm ? 'compute' : 'memory' };
}
function sum(parts) {
  const out = { ncu: 0, flops: 0, bytes: 0, phases: parts };
  for (const p of parts) { out.ncu += p.ncu; out.flops += p.flops; out.bytes += p.bytes; }
  const c = parts.filter(p => p.bound === 'compute').reduce((a, p) => a + p.ncu, 0);
  out.bound = c >= out.ncu / 2 ? 'compute' : 'memory';
  return out;
}
const pos = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

/* calibration: reference seconds per (billion params · megapixel · step) for diffusion, and per
   (billion params · audio second) for transcription, both measured on the reference class of device */
export const CALIBRATION = Object.freeze({
  diffusionSecondsPerBParamMpStep: 0.096,
  transcriptionSecondsPerBParamAudioSecond: 0.013
});

export const WORKLOADS = Object.freeze({
  llm: {
    label: 'Language model (generation)', unit: 'tokens',
    fields: ['paramsB', 'bits', 'tokensIn', 'tokensOut', 'batch'],
    /* batch: how many requests McCluster's scheduler runs together on one device. Each decode step reads the
       weights once for the whole batch, so a request's share of that traffic is weights / batch. The scheduler
       sets it and records it on the lease; a provider cannot raise its own pay by claiming a smaller batch. */
    work(q) {
      const N = pos(q.paramsB) * B, bits = pos(q.bits, 4), tin = pos(q.tokensIn), tout = pos(q.tokensOut);
      const batch = Math.max(1, Math.floor(pos(q.batch, 1))), weights = N * bits / 8;
      return sum([phase(2 * N * tin, weights / batch), phase(2 * N * tout, weights * tout / batch)]);
    }
  },
  embedding: {
    label: 'Embeddings', unit: 'tokens', fields: ['paramsB', 'tokens'],
    work(q) { const N = pos(q.paramsB) * B; return sum([phase(2 * N * pos(q.tokens), N * 2)]); }
  },
  diffusion: {
    label: 'Image generation (diffusion)', unit: 'megapixel-steps', fields: ['paramsB', 'megapixels', 'steps', 'images'],
    work(q) {
      const s = CALIBRATION.diffusionSecondsPerBParamMpStep * pos(q.paramsB) * pos(q.megapixels) * pos(q.steps) * pos(q.images, 1);
      return sum([phase(s * REFERENCE.flopsPerSecond, 0)]);
    }
  },
  transcription: {
    label: 'Speech to text', unit: 'audio seconds', fields: ['paramsB', 'audioSeconds'],
    work(q) {
      const s = CALIBRATION.transcriptionSecondsPerBParamAudioSecond * pos(q.paramsB) * pos(q.audioSeconds);
      return sum([phase(s * REFERENCE.flopsPerSecond, 0)]);
    }
  },
  training: {
    label: 'Training / fine-tuning', unit: 'tokens', fields: ['paramsB', 'tokens'],
    /* forward + backward ≈ 6·N FLOPs per token (the standard estimate); compute-bound */
    work(q) { return sum([phase(6 * pos(q.paramsB) * B * pos(q.tokens), 0)]); }
  },
  render: {
    label: '3D rendering', unit: 'reference render seconds', fields: ['referenceSeconds'],
    /* a scene's cost is measured once on a reference device; the job states it and redundancy checks it */
    work(q) { return sum([phase(pos(q.referenceSeconds) * REFERENCE.flopsPerSecond, 0)]); }
  },
  generic: {
    label: 'Custom (FLOPs and bytes)', unit: 'FLOPs', fields: ['flops', 'bytes'],
    work(q) { return sum([phase(pos(q.flops), pos(q.bytes))]); }
  }
});

export function workNcu(kind, quantities = {}) {
  const w = WORKLOADS[kind];
  if (!w) throw new Error(`unknown workload "${kind}"`);
  const out = w.work(quantities || {});
  return { kind, ...out, ncu: round(out.ncu, 6) };
}

/* ---------- 4. DEVICES: HOW FAST, AND HOW FAST IS POSSIBLE ----------
   A device's speed S (NCU per second) is measured, never declared: McCluster sends benchmark jobs with fresh
   inputs, and S = verified NCU ÷ the wall time the server saw between handing out the lease and receiving the
   proven result. Its ceiling is the roofline of its spec sheet: it can beat the reference by at most its FLOP
   ratio on compute-bound work and its bandwidth ratio on memory-bound work. */
export function ceilingNcuPerSecond(hardwareKey, bound = 'compute') {
  const h = HARDWARE[hardwareKey];
  if (!h) return null;
  const f = (h.tflops * 1e12) / REFERENCE.flopsPerSecond, m = (h.gbps * 1e9) / REFERENCE.bytesPerSecond;
  return bound === 'memory' ? m : bound === 'compute' ? f : Math.max(f, m);
}

/* SPEED IS PER WORKLOAD, NOT ONE NUMBER (v1.1). A card that is fast on compute-bound work can be slow on
   memory-bound work, and precision and batch change both. So a device's speed is stored per benchmark key:
   workload class × precision × batch bucket (1, 2–7, 8–31, 32+). A plausibility check compares a job against the
   key it ran under; a key never benchmarked has no speed and the job is fully audited. */
export function batchBucket(batch) {
  const b = Math.max(1, Math.floor(pos(batch, 1)));
  return b === 1 ? '1' : b < 8 ? '2-7' : b < 32 ? '8-31' : '32+';
}
export function benchmarkKey({ kind, precision = 'fp16', batch = 1 } = {}) {
  return [String(kind || 'generic'), String(precision || 'fp16'), batchBucket(batch)].join('|');
}

/* S over one set of runs (verified only, over server-observed time) */
export function measuredSpeed(runs = []) {
  let ncu = 0, seconds = 0;
  for (const r of runs) if (r && r.verified !== false && pos(r.ncu) && pos(r.wallSeconds)) { ncu += r.ncu; seconds += r.wallSeconds; }
  return seconds > 0 ? round(ncu / seconds, 6) : 0;
}

/* the device's profile: S per benchmark key, never pooled across keys */
export function speedProfile(runs = []) {
  const groups = {};
  for (const r of runs) { const k = benchmarkKey(r || {}); (groups[k] = groups[k] || []).push(r); }
  const out = {};
  for (const k of Object.keys(groups)) { const sp = measuredSpeed(groups[k]); if (sp > 0) out[k] = { speed: sp, runs: groups[k].filter(r => r && r.verified !== false).length }; }
  return out;
}

/* plausible = not faster than physics allows (spec ceiling × margin) and not much faster than its own benchmark
   for the same key (workload class × precision × batch bucket: pass `profile` and `key`, or a `benchmarkSpeed`
   already looked up for that key) */
export function plausibility({ ncu, wallSeconds, hardwareKey, bound, benchmarkSpeed, profile, key }, policy = POLICY) {
  if (!pos(benchmarkSpeed) && profile && key && profile[key]) benchmarkSpeed = profile[key].speed;
  const speed = pos(wallSeconds) ? ncu / wallSeconds : Infinity;
  const ceiling = ceilingNcuPerSecond(hardwareKey, bound);
  const reasons = [];
  if (ceiling != null && speed > ceiling * policy.plausibility.ceilingMargin) reasons.push('faster than the hardware can physically run');
  if (pos(benchmarkSpeed) && speed > benchmarkSpeed * policy.plausibility.benchmarkMargin) reasons.push('much faster than this device benchmarks');
  return { speed: round(speed, 6), ceiling, plausible: reasons.length === 0, reasons };
}

/* ---------- 5. POLICY (the constants a reviewer can argue with, in one place) ---------- */
export const POLICY = Object.freeze({
  /* what a provider is paid per verified NCU: 100 µ$ = $0.36 per reference-hour at full use */
  providerMicroUsdPerNcu: 100,
  networkMicroUsdPerGb: 10000,      // $0.01 per GB moved
  storageMicroUsdPerGbHour: 50,     // $0.00005 per GB-hour kept
  reserveRate: 0.15,                // θ: network reliability & refund reserve, on the cost subtotal
  marginRate: 0.5,                  // m: McCluster's platform margin, on the cost subtotal
  surge: { target: 0.7, strength: 0.5 }, // μ = 1 + γ·max(0, U − U*)/(1 − U*), between 1 and 1 + γ
  audit: { base: 0.03, newcomer: 0.25, probationJobs: 20, safety: 2, afterFailureJobs: 50 },
  holdback: { min: 0.1, max: 0.5, days: 7 },
  reputation: { priorPass: 2, priorFail: 2, failWeight: 10, strikes: 3 },
  plausibility: { ceilingMargin: 1.25, benchmarkMargin: 1.5 },
  microUsdPerMcc: 1000              // 1 MCC = $0.001: the existing credit (1,000 credits = $1)
});

/* ---------- 6. PRICE ----------
       C_p = NCU · r_p · μ                      provider pay (μ: surge on busy classes; the provider gets it too)
       C_v = ρ · C_p                            verification: the expected cost of re-running audited jobs
       C_n = GB_moved · r_net    C_s = GB·h · r_store
       S   = C_p + C_v + C_n + C_s              cost subtotal
       P   = S · (1 + θ + m)                    customer price: subtotal + reserve θ·S + margin m·S
   θ and m are multipliers on the cost subtotal S, not shares of the price. What they produce is the revenue
   allocation, each line's share of P: with the defaults (ρ = 3–5%) about 59% provider, ~3% verification, ~9%
   reserve and ~29% McCluster, landing near the blueprint's 60/30/10 target. The receipt reports the allocation
   that actually happened. All defaults are provisional (docs/control-plane/COMPUTEOS-ECONOMICS.md §11). */
export function surgeMultiplier(utilization, policy = POLICY) {
  const U = Math.min(1, Math.max(0, Number(utilization) || 0)), { target, strength } = policy.surge;
  return 1 + strength * Math.max(0, U - target) / (1 - target);
}

export function quote({ kind, quantities, gbMoved = 0, gbHours = 0, utilization = 0, auditRate } = {}, policy = POLICY) {
  const work = workNcu(kind, quantities);
  const mu = surgeMultiplier(utilization, policy);
  const rho = auditRate == null ? policy.audit.base : clamp(auditRate, 0, 1);
  const provider = work.ncu * policy.providerMicroUsdPerNcu * mu;
  const verification = rho * provider;
  const network = pos(gbMoved) * policy.networkMicroUsdPerGb;
  const storage = pos(gbHours) * policy.storageMicroUsdPerGbHour;
  const subtotal = provider + verification + network + storage;
  const lines = {
    provider: Math.round(provider), verification: Math.round(verification),
    network: Math.round(network), storage: Math.round(storage),
    reserve: Math.round(subtotal * policy.reserveRate)
  };
  const total = Math.max(1, Math.round(subtotal * (1 + policy.reserveRate + policy.marginRate)));
  /* the margin takes the rounding, so the lines always add up to the price, to the micro-dollar */
  lines.margin = total - lines.provider - lines.verification - lines.network - lines.storage - lines.reserve;
  return {
    version: VERSION, versions: VERSIONS, kind, work, surge: round(mu, 4), auditRate: rho,
    microUsd: total, mcc: round(total / policy.microUsdPerMcc, 4), usd: round(total / 1e6, 6),
    lines,
    split: Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, round(v / total, 4)]))
  };
}

/* ---------- 7. WHAT A DEVICE EARNS, HONESTLY ----------
   Gross per hour = S · 3600 · r_p · utilization; energy per hour = watts · utilization / 1000 · $/kWh. Most
   marketplaces show the gross. This shows the net after the owner's own electricity, and says plainly when a
   device costs more to run than it earns. */
export function providerEarnings({ hardwareKey, speed, watts, kwhPriceUsd = 0.3, utilization = 1, reputation = 0.5, surge = 1 } = {}, policy = POLICY) {
  const h = HARDWARE[hardwareKey];
  const S = pos(speed) || (h ? estimatedSpeed(hardwareKey) : 0);
  const W = pos(watts) || (h ? h.watts : 0);
  const u = clamp(utilization, 0, 1);
  const grossPerHour = S * 3600 * policy.providerMicroUsdPerNcu * u * surge / 1e6;
  const energyPerHour = W * u / 1000 * pos(kwhPriceUsd);
  const hold = holdbackFraction(reputation, policy);
  const net = grossPerHour - energyPerHour;
  return {
    speed: round(S, 4), watts: W, utilization: u,
    grossPerHourUsd: round(grossPerHour, 4), energyPerHourUsd: round(energyPerHour, 4),
    netPerHourUsd: round(net, 4), netPer30DaysUsd: round(net * 24 * 30, 2),
    heldBackShare: hold, profitable: net > 0,
    breakEvenKwhUsd: W > 0 ? round(grossPerHour / (W * u / 1000 || 1), 4) : null,
    ncuPerJoule: W > 0 ? round(S / W, 6) : null
  };
}

/* before its first benchmark, a known card is estimated from its spec sheet: 35% of the lesser of its compute
   ceiling and twice its bandwidth ceiling, the factor that puts the reference card itself at ~1.0 NCU/s. The
   measured number replaces it after the first verified benchmark; an estimate never sets anyone's pay. */
export function estimatedSpeed(hardwareKey) {
  const c = ceilingNcuPerSecond(hardwareKey, 'compute'), m = ceilingNcuPerSecond(hardwareKey, 'memory');
  return c == null ? 0 : round(0.35 * Math.min(c, m * 2), 4);
}

/* ---------- 8. TRUST: REPUTATION, AUDITS, HOLDBACK ----------
   Reputation r is the mean of a Beta posterior over "this provider's results are honest", with a failed audit
   weighing ten passes:  r = (α₀ + passes) / (α₀ + β₀ + passes + w·fails).
   Holdback h = h_min + (h_max − h_min)(1 − r) of each payout waits `days` before it can be paid out; it is what a
   cheater loses. Audit rate ρ: everything is checked during probation and after a failure; otherwise
       ρ = max( ρ_base + (ρ_new − ρ_base)(1 − r) ,  k · e / (e + L) )
   where e is what one job pays, L is what is forfeited if caught (the held-back balance) and k a safety factor.
   The second term is the deterrence floor: faking a job is worth (1 − ρ)·e and costs ρ·L, which is negative
   whenever ρ > e / (e + L). */
export function reputation({ passes = 0, fails = 0 } = {}, policy = POLICY) {
  const { priorPass, priorFail, failWeight } = policy.reputation;
  return round((priorPass + pos(passes)) / (priorPass + priorFail + pos(passes) + failWeight * pos(fails)), 4);
}

export function holdbackFraction(r, policy = POLICY) {
  const { min, max } = policy.holdback;
  return round(min + (max - min) * (1 - clamp(r, 0, 1)), 4);
}

export function auditRate({ reputation: r = 0.5, verifiedJobs = 0, jobsSinceFailure = Infinity, jobPayoutMicroUsd = 0, heldBackMicroUsd = 0 } = {}, policy = POLICY) {
  const a = policy.audit;
  if (verifiedJobs < a.probationJobs) return { rate: 1, reason: 'probation: every job is checked until ' + a.probationJobs + ' have passed' };
  if (jobsSinceFailure < a.afterFailureJobs) return { rate: 1, reason: 'after a failed audit: every job is checked for ' + a.afterFailureJobs + ' jobs' };
  const byTrust = a.base + (a.newcomer - a.base) * (1 - clamp(r, 0, 1));
  const e = pos(jobPayoutMicroUsd), L = pos(heldBackMicroUsd);
  const floor = e > 0 ? Math.min(1, a.safety * e / (e + L)) : 0;
  const rate = clamp(Math.max(byTrust, floor), 0, 1);
  return { rate: round(rate, 4), byTrust: round(byTrust, 4), deterrenceFloor: round(floor, 4), reason: floor > byTrust ? 'deterrence floor: little is held back against this job' : 'trust' };
}

/* the chance a provider faking n jobs is caught at least once */
export function catchProbability(rate, n) { return round(1 - Math.pow(1 - clamp(rate, 0, 1), Math.max(0, n)), 6); }

/* expected value of faking one job (negative = cheating loses money) */
export function cheatValue({ rate, jobPayoutMicroUsd, heldBackMicroUsd }) {
  const p = clamp(rate, 0, 1);
  return Math.round((1 - p) * pos(jobPayoutMicroUsd) - p * pos(heldBackMicroUsd));
}

/* ---------- 9. HOW A RESULT IS CHECKED ----------
   Every result is bound to its job: the provider returns SHA-256(job id ‖ nonce ‖ output), so an answer cannot
   be copied from another job. Audited jobs are re-run by a different owner on a different network (or a
   McCluster node); canaries are jobs whose answer McCluster already knows, indistinguishable from real work. */
export const VERIFICATION = Object.freeze({
  llm: { method: 'likelihood audit + re-runs + canaries', provisional: true, conclusive: false, detail: 'the auditor scores the returned tokens under the claimed model in one prompt pass, far cheaper than generating them. A substitute model can sometimes write plausible text, so a likelihood score is a screen, never proof of which model ran: a low score sends the job to a full re-run, and re-runs and canaries keep running alongside it', threshold: 'provisional: mean token log-likelihood within 0.15 nats of the auditor\'s own sample, to be calibrated per model family, tokenizer, quantization and sampling setting before it decides anything' },
  embedding: { method: 're-run and compare', detail: 'cosine similarity of every vector against the auditor\'s', threshold: 'cosine ≥ 0.999' },
  diffusion: { method: 're-run with the same seed', detail: 'structural similarity of the two images', threshold: 'SSIM ≥ 0.97' },
  transcription: { method: 're-run and compare', detail: 'word error rate between the two transcripts', threshold: 'WER ≤ 2%' },
  training: { method: 'checkpoint spot-check', detail: 're-run a random slice of steps from the last checkpoint and compare the loss', threshold: 'loss within 1%' },
  render: { method: 're-render a random tile', detail: 'pixel difference on a tile the provider could not predict', threshold: 'PSNR ≥ 40 dB' },
  generic: { method: 're-run and compare', detail: 'exact output hash for deterministic jobs', threshold: 'hashes equal' }
});

/* ---------- 10. SETTLEMENT: A BALANCED LEDGER ----------
   Double entry in µ$: every settled job moves the customer's reserved credit into accounts that add back to
   exactly what was charged. The provider's pay splits into available and held back; a failed audit sends the
   held-back balance to the reserve and refunds the customer from it. */
export function settle({ jobId, quoteResult, holdback = 0.5, auditPassed = null }) {
  const q = quoteResult, held = Math.round(q.lines.provider * clamp(holdback, 0, 1));
  const entries = auditPassed === false
    ? [
        { account: 'customer', amount: q.microUsd },                     // refunded in full
        { account: 'reserve', amount: -q.microUsd }
      ]
    : [
        { account: 'customer', amount: -q.microUsd },
        { account: 'provider:available', amount: q.lines.provider - held },
        { account: 'provider:held', amount: held },
        { account: 'verification', amount: q.lines.verification },
        { account: 'network', amount: q.lines.network + q.lines.storage },
        { account: 'reserve', amount: q.lines.reserve },
        { account: 'platform', amount: q.lines.margin }
      ];
  const balance = entries.reduce((a, e) => a + e.amount, 0);
  if (balance !== 0) throw new Error('unbalanced settlement for ' + jobId + ': ' + balance);
  return { jobId, entries, balanced: true };
}

/* ---------- 11. RECEIPT: WHAT A SETTLED JOB KEEPS FOREVER ----------
   One receipt per lease attempt. It carries the quote it was priced from, the settlement's balanced entries and
   every version, so it can be recomputed exactly years later. `settlementId` is the unique accounting
   transaction; `idempotencyKey` (lease id : attempt) is what the ledger must hold unique, so the same attempt can
   never settle twice. The engine stamps; it does not store. */
export function receipt({ quoteId, settlementId, leaseId, attempt = 1, quoteResult, settlement, measuredNcu, benchmark, audit = null }) {
  if (!quoteId || !settlementId) throw new Error('a receipt needs its quote_id and settlement_id');
  if (!leaseId) throw new Error('a receipt needs the lease it settles');
  if (!settlement || !settlement.balanced) throw new Error('a receipt needs a balanced settlement');
  const v = quoteResult && quoteResult.versions ? quoteResult.versions : VERSIONS;
  return {
    quote_id: String(quoteId), settlement_id: String(settlementId),
    idempotency_key: String(leaseId) + ':' + Math.max(1, Math.floor(pos(attempt, 1))),
    engine_version: v.engine, pricing_version: v.pricing, reference_device_version: v.referenceDevice,
    benchmark_version: v.benchmark, audit_policy_version: v.auditPolicy,
    kind: quoteResult.kind, quoted_ncu: quoteResult.work.ncu, measured_ncu: measuredNcu == null ? null : round(pos(measuredNcu), 6),
    benchmark_key: benchmark || null, price_micro_usd: quoteResult.microUsd, lines: quoteResult.lines,
    entries: settlement.entries, audit
  };
}

/* ---------- helpers ---------- */
function clamp(v, lo, hi) { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; }
function round(v, d) { const f = 10 ** d; return Math.round(v * f) / f; }
export const usd = microUsd => microUsd / 1e6;
