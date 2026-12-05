/* McCLUSTER COMPUTEOS · COMPUTE ECONOMICS v1.3 — one engine, two callers.

   The Worker (`workers/mccluster/src/compute-api.js`) quotes with it; Control's Compute app draws the same numbers
   with it. There is no second copy of this math anywhere. Pure functions, no I/O, no clock, no randomness: every
   answer is reproducible from its inputs, so a receipt can be recomputed by anyone.
   The spec, with the reasoning behind every constant: docs/control-plane/COMPUTEOS-ECONOMICS.md.

   NOT LIVE. Nothing here charges anyone. The quote is published read-only; settlement functions build entries
   but nothing posts them; payouts are disabled. Pricing is provisional until calibration and financial review.

   THE IDEAS
   1. Pay for verified useful work, never for claimed time. 1 NCU = one second of the McCluster reference device's
      work; a job's NCU comes from what it produced, through a roofline model of its FLOPs and bytes, so it is the
      same number whichever machine ran it.
   2. Price through the platform's existing gateway rule, not a second one: the job's costs (provider pay,
      pooled verification, network, storage) are the gateway's "upstream cost", retail is
      ceil(cost / (1 − margin_bps/10,000)) exactly as compute_retail_microusd computes it, and the charge is whole
      credits, max(1, ceil(retail / 1000)), exactly as compute_reserve_credits / compute_settle_request charge it.
   3. Pay from measurement, never from a spec sheet. The hardware table is a physical ceiling for spotting fakes;
      what a device earns comes from its verified, sustained, per-workload benchmarks.
   4. One economy, three kinds of operator: McCluster-hosted (OVH Core), the owner's own machines and independent
      contributors settle through the same entries, differing only in who is paid, what is held back and what
      data they may see.
   5. Cheating has negative expected value, against everything a provider has in flight, not one job.
   6. Owning the hardware is the credit (owner, 2026-12-05): work a customer runs on a device enrolled to their own
      org costs nothing and is never metered for billing. Credits pay for other people's hardware, never your own.

   UNITS. Money is integer micro-dollars (µ$) in every ledger line. MCC are the credits the platform already sells:
   1,000 MCC = $1, 1 MCC = 1,000 µ$ (compute_credits_for_microusd, supabase/migrations/20260913032256). Prepaid
   service credits: not a token, not tradable, not an investment. */

export const VERSION = 'computeos-economics/v1.3';

/* ECONOMIC VERSIONING (owner, 2026-12-05: mandatory). Every quote and every receipt carries all five, so a later
   change to any rule never rewrites what a contributor earned or a customer was charged. Bump the one that
   changed: pricing for POLICY's money constants, reference device for REFERENCE or CALIBRATION, benchmark for how
   speed is measured, audit policy for reputation, holdback, audit rate, operators or VERIFICATION. */
export const VERSIONS = Object.freeze({
  engine: VERSION,
  pricing: 'pricing/2026-12-05-provisional-gateway-bps+owned-hardware-free',
  referenceDevice: 'MRD-1',
  benchmark: 'benchmark/v1-per-class',
  auditPolicy: 'audit/v1.3'
});

/* ---------- 1. THE REFERENCE DEVICE ----------
   Defined by two sustained rates, not a product name, so the unit never drifts when a card is discontinued:
   82.6 TFLOP/s of dense half-precision tensor work and 705.6 GB/s of memory traffic. (What an RTX 4090 sustains in
   practice: ~50% of its FP32-accumulate tensor peak, ~70% of its bandwidth. That is where they came from, not what
   they mean.) */
export const REFERENCE = Object.freeze({
  name: 'McCluster Reference Device (MRD-1)',
  flopsPerSecond: 82.6e12,
  bytesPerSecond: 705.6e9
});

/* ---------- 2. KNOWN HARDWARE: PHYSICAL CEILINGS, NEVER PRICES ----------
   One basis for every card: the highest dense FP16 tensor rate the card allows in any accumulate mode (FP32 where
   it has no tensor cores), peak memory bandwidth, memory and board power, from public spec sheets. On GeForce
   cards FP16-accumulate is twice FP32-accumulate; data-centre cards run both at full rate. That is why an RTX 4090
   (330) sits above an A100 (312) here: at FP16-accumulate peak it really can, briefly. These numbers decide one
   thing only, whether a claimed speed is physically impossible, and they are deliberately the highest so an
   honest card is never flagged. They are not authoritative for anything else: pay and pricing come from verified,
   sustained, per-workload measurements (section 4). Values marked approx are to be confirmed against the vendor's
   sheet; an unknown card simply has no ceiling and is fully audited until benchmarked. */
export const HARDWARE = Object.freeze({
  'rtx-5090':     { label: 'NVIDIA RTX 5090',            tflops: 419, gbps: 1792, vramGb: 32,  watts: 575, idleWatts: 30 },
  'rtx-4090':     { label: 'NVIDIA RTX 4090',            tflops: 330, gbps: 1008, vramGb: 24,  watts: 450, idleWatts: 25 },
  'rtx-4080':     { label: 'NVIDIA RTX 4080',            tflops: 195, gbps: 717,  vramGb: 16,  watts: 320, idleWatts: 20 },
  'rtx-3090':     { label: 'NVIDIA RTX 3090',            tflops: 142, gbps: 936,  vramGb: 24,  watts: 350, idleWatts: 25 },
  'rtx-3080':     { label: 'NVIDIA RTX 3080 (10 GB)',    tflops: 119, gbps: 760,  vramGb: 10,  watts: 320, idleWatts: 20 },
  'rtx-3060':     { label: 'NVIDIA RTX 3060 (12 GB)',    tflops: 51,  gbps: 360,  vramGb: 12,  watts: 170, idleWatts: 15 },
  'a100-80gb':    { label: 'NVIDIA A100 80 GB',          tflops: 312, gbps: 2039, vramGb: 80,  watts: 400, idleWatts: 50 },
  'h100-sxm':     { label: 'NVIDIA H100 SXM',            tflops: 989, gbps: 3350, vramGb: 80,  watts: 700, idleWatts: 70 },
  'l4':           { label: 'NVIDIA L4',                  tflops: 121, gbps: 300,  vramGb: 24,  watts: 72,  idleWatts: 16 },
  't4':           { label: 'NVIDIA T4',                  tflops: 65,  gbps: 320,  vramGb: 16,  watts: 70,  idleWatts: 10 },
  'quadro-k2200': { label: 'NVIDIA Quadro K2200',        tflops: 1.4, gbps: 80,   vramGb: 4,   watts: 68,  idleWatts: 8 },
  'apple-m4-max': { label: 'Apple M4 Max (40-core GPU)', tflops: 34,  gbps: 546,  vramGb: 128, watts: 120, idleWatts: 10, approx: true }
});

/* Core's inventory names a GPU in the vendor's words (core/src/compute/hardware.mjs). This maps a name to a row
   above, or to null: an unmapped card (an RTX 5070 Ti, any AMD card today) is never guessed at; it has no ceiling,
   no estimate, and is fully audited until its own benchmarks exist. */
const HARDWARE_NAMES = [
  [/rtx\s*5090/i, 'rtx-5090'], [/rtx\s*4090/i, 'rtx-4090'], [/rtx\s*4080(?!\s*super)/i, 'rtx-4080'],
  [/rtx\s*3090(?!\s*ti)/i, 'rtx-3090'], [/rtx\s*3080(?!\s*ti)/i, 'rtx-3080'], [/rtx\s*3060(?!\s*ti)/i, 'rtx-3060'],
  [/a100.*80\s*gb|a100[-\s]*80/i, 'a100-80gb'], [/h100.*sxm/i, 'h100-sxm'], [/\bl4\b/i, 'l4'], [/\bt4\b/i, 't4'],
  [/quadro\s*k2200/i, 'quadro-k2200'], [/m4\s*max/i, 'apple-m4-max']
];
export function hardwareKeyFor(name) {
  const s = String(name || '');
  for (const [re, key] of HARDWARE_NAMES) if (re.test(s)) return key;
  return null;
}

/* ---------- 3. WORK: WHAT A JOB COSTS, IN NCU ----------
   Roofline: a phase takes as long as its slower limit.
       t_ref(phase) = max( FLOPs / F_ref , bytes / B_ref )          NCU(job) = Σ t_ref(phase)
   A phase with nothing to do costs nothing: zero tokens, zero images, zero seconds are zero work. Every quantity is
   something the result proves (the tokens are in the output, the image has its pixels), never a provider's word. */
const B = 1e9;

function phase(flops, bytes) {
  const tc = flops / REFERENCE.flopsPerSecond, tm = bytes / REFERENCE.bytesPerSecond;
  return { ncu: Math.max(tc, tm), flops, bytes, bound: tc >= tm ? 'compute' : 'memory' };
}
function sum(parts) {
  const out = { ncu: 0, flops: 0, bytes: 0, phases: parts };
  for (const p of parts) { out.ncu += p.ncu; out.flops += p.flops; out.bytes += p.bytes; }
  const c = parts.filter(p => p.bound === 'compute').reduce((a, p) => a + p.ncu, 0);
  out.bound = out.ncu === 0 ? 'none' : c >= out.ncu / 2 ? 'compute' : 'memory';
  return out;
}
/* a positive amount, or the default when absent or invalid */
const pos = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
/* a count where zero means zero: the default applies only when the field is missing */
const count = (v, d) => (v === undefined || v === null || v === '') ? d : Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0);

export const CALIBRATION = Object.freeze({
  /* reference seconds per (billion params · megapixel · step), and per (billion params · audio second); provisional
     until re-measured on the reference machine */
  diffusionSecondsPerBParamMpStep: 0.096,
  transcriptionSecondsPerBParamAudioSecond: 0.013
});

export const WORKLOADS = Object.freeze({
  llm: {
    label: 'Language model (generation)', unit: 'tokens',
    fields: ['paramsB', 'activeParamsB', 'bits', 'tokensIn', 'tokensOut', 'batch', 'contextTokens', 'kvBytesPerToken'],
    /* paramsB is the whole model; activeParamsB the part each token uses (a mixture-of-experts model activates only
       some experts per token; dense models leave it empty). batch is set by McCluster's scheduler and recorded on
       the lease: the weight read of a step is shared by the batch, in the prompt phase and in generation alike.
       The KV cache is not shared: each generated token reads its own request's cache, contextTokens ×
       kvBytesPerToken (both from the model and the request, both optional). */
    work(q) {
      const N = pos(q.paramsB) * B, Na = Math.min(N, pos(q.activeParamsB, pos(q.paramsB)) * B);
      const bits = pos(q.bits, 4), tin = count(q.tokensIn, 0), tout = count(q.tokensOut, 0);
      const batch = Math.max(1, Math.floor(pos(q.batch, 1)));
      const weightsAll = N * bits / 8, weightsActive = Na * bits / 8;
      const kv = count(q.contextTokens, tin) * count(q.kvBytesPerToken, 0);
      const parts = [];
      if (tin > 0) parts.push(phase(2 * Na * tin, Math.min(weightsAll, weightsActive * tin) / batch));
      if (tout > 0) parts.push(phase(2 * Na * tout, tout * (weightsActive / batch + kv)));
      return sum(parts);
    }
  },
  embedding: {
    label: 'Embeddings', unit: 'tokens', fields: ['paramsB', 'tokens'],
    work(q) { const N = pos(q.paramsB) * B, t = count(q.tokens, 0); return sum(t > 0 ? [phase(2 * N * t, N * 2)] : []); }
  },
  diffusion: {
    label: 'Image generation (diffusion)', unit: 'megapixel-steps', fields: ['paramsB', 'megapixels', 'steps', 'images'],
    work(q) {
      const s = CALIBRATION.diffusionSecondsPerBParamMpStep * pos(q.paramsB) * count(q.megapixels, 0) * count(q.steps, 0) * count(q.images, 1);
      return sum(s > 0 ? [phase(s * REFERENCE.flopsPerSecond, 0)] : []);
    }
  },
  transcription: {
    label: 'Speech to text', unit: 'audio seconds', fields: ['paramsB', 'audioSeconds'],
    work(q) {
      const s = CALIBRATION.transcriptionSecondsPerBParamAudioSecond * pos(q.paramsB) * count(q.audioSeconds, 0);
      return sum(s > 0 ? [phase(s * REFERENCE.flopsPerSecond, 0)] : []);
    }
  },
  training: {
    label: 'Training / fine-tuning', unit: 'tokens', fields: ['paramsB', 'tokens'],
    /* forward + backward ≈ 6·N FLOPs per token (the standard estimate); compute-bound */
    work(q) { const f = 6 * pos(q.paramsB) * B * count(q.tokens, 0); return sum(f > 0 ? [phase(f, 0)] : []); }
  },
  render: {
    label: '3D rendering', unit: 'reference render seconds', fields: ['referenceSeconds'],
    work(q) { const s = count(q.referenceSeconds, 0); return sum(s > 0 ? [phase(s * REFERENCE.flopsPerSecond, 0)] : []); }
  },
  generic: {
    label: 'Custom (FLOPs and bytes)', unit: 'FLOPs', fields: ['flops', 'bytes'],
    work(q) { const f = count(q.flops, 0), b = count(q.bytes, 0); return sum(f + b > 0 ? [phase(f, b)] : []); }
  }
});

export function workNcu(kind, quantities = {}) {
  if (!Object.prototype.hasOwnProperty.call(WORKLOADS, kind)) throw new Error(`unknown workload "${kind}"`);
  const out = WORKLOADS[kind].work(quantities || {});
  return { kind, ...out, ncu: round(out.ncu, 6) };
}

/* ---------- 4. DEVICES: MEASURED, PER WORKLOAD ----------
   A device's speed is measured, never declared: McCluster sends benchmark jobs with fresh inputs and S = verified
   NCU ÷ the wall time the server saw. It is kept per benchmark key, workload class × precision × batch bucket
   (1, 2–7, 8–31, 32+), because one number hides the difference between compute-bound and memory-bound work. A job
   is judged against its own key; a key never benchmarked has no speed, and auditRate checks that job at 100%. */
export function ceilingNcuPerSecond(hardwareKey, bound = 'compute') {
  const h = HARDWARE[hardwareKey];
  if (!h) return null;
  const f = (h.tflops * 1e12) / REFERENCE.flopsPerSecond, m = (h.gbps * 1e9) / REFERENCE.bytesPerSecond;
  return bound === 'memory' ? m : bound === 'compute' ? f : Math.max(f, m);
}

export function batchBucket(batch) {
  const b = Math.max(1, Math.floor(pos(batch, 1)));
  return b === 1 ? '1' : b < 8 ? '2-7' : b < 32 ? '8-31' : '32+';
}
export function benchmarkKey({ kind, precision = 'fp16', batch = 1 } = {}) {
  return [String(kind || 'generic'), String(precision || 'fp16'), batchBucket(batch)].join('|');
}

export function measuredSpeed(runs = []) {
  let ncu = 0, seconds = 0;
  for (const r of runs) if (r && r.verified !== false && pos(r.ncu) && pos(r.wallSeconds)) { ncu += r.ncu; seconds += r.wallSeconds; }
  return seconds > 0 ? round(ncu / seconds, 6) : 0;
}

export function speedProfile(runs = []) {
  const groups = {};
  for (const r of runs) { const k = benchmarkKey(r || {}); (groups[k] = groups[k] || []).push(r); }
  const out = {};
  for (const k of Object.keys(groups)) { const sp = measuredSpeed(groups[k]); if (sp > 0) out[k] = { speed: sp, runs: groups[k].filter(r => r && r.verified !== false).length }; }
  return out;
}

export function isBenchmarked(profile, key) { return !!(profile && key && profile[key] && pos(profile[key].speed)); }

export function plausibility({ ncu, wallSeconds, hardwareKey, bound, benchmarkSpeed, profile, key }, policy = POLICY) {
  if (!pos(benchmarkSpeed) && profile && key && profile[key]) benchmarkSpeed = profile[key].speed;
  const speed = pos(wallSeconds) ? ncu / wallSeconds : Infinity;
  const ceiling = ceilingNcuPerSecond(hardwareKey, bound);
  const reasons = [];
  if (ceiling != null && speed > ceiling * policy.plausibility.ceilingMargin) reasons.push('faster than the hardware can physically run');
  if (pos(benchmarkSpeed) && speed > benchmarkSpeed * policy.plausibility.benchmarkMargin) reasons.push('much faster than this device benchmarks');
  return { speed: round(speed, 6), ceiling, benchmarked: pos(benchmarkSpeed) > 0, plausible: reasons.length === 0, reasons };
}

/* ---------- 5. OPERATORS AND DATA ----------
   One economy. The same entries settle a job on any machine; the operator decides only who is paid, whether pay
   is held back, whether probation applies and what data the machine may see. `self` is the customer's own
   hardware (5b): nothing is metered, so it has no pay, holdback, probation or audit at all. */
export const OPERATORS = Object.freeze({
  hosted:      { label: 'McCluster-hosted (OVH Core)', payable: false, holdback: false, probation: false, referee: true,  metered: true },
  owner:       { label: 'The owner\'s own machines',   payable: false, holdback: false, probation: false, referee: false, metered: true },
  contributor: { label: 'Independent contributor',     payable: true,  holdback: true,  probation: true,  referee: false, metered: true },
  self:        { label: 'Your own hardware',           payable: false, holdback: false, probation: false, referee: false, metered: false }
});
/* a customer's data policy decides which operators may run the job; confidential is the default, so a private
   prompt never reaches a third party's machine unless the customer chose public. Your own hardware may always
   run your own job: it is not a third party. */
export const DATA_POLICIES = Object.freeze({
  confidential: { label: 'Confidential (default)', operators: ['self', 'hosted', 'owner'] },
  public:       { label: 'Public data',            operators: ['self', 'hosted', 'owner', 'contributor'] }
});
export function routeAllowed({ dataPolicy = 'confidential', operator }) {
  const p = Object.prototype.hasOwnProperty.call(DATA_POLICIES, dataPolicy) ? DATA_POLICIES[dataPolicy] : DATA_POLICIES.confidential;
  return p.operators.includes(operator);
}
function op(operator) { return Object.prototype.hasOwnProperty.call(OPERATORS, operator) ? OPERATORS[operator] : OPERATORS.contributor; }

/* ---------- 5b. OWNED HARDWARE IS THE CREDIT (owner, 2026-12-05) ----------
   "When you buy your own hardware and install this OS onto it, it's literally gonna be unlimited credits. The fact
   that you own this is the credit."
   A job whose customer owns the device that runs it costs nothing and is never metered for billing: no credits
   reserved or charged, no minimum charge, no margin, reserve or verification, no payout and no audit (nothing is
   sold and nobody is paid). Its NCU is still counted, so the owner can see what their own machine did.
   Ownership is proven by enrollment, never claimed by the caller: the device joined through a one-time credential
   issued to the customer's org (compute_enroll_once), which stamped the node's org_id and
   labels.enrolled_trust = 'owned'. A quarantined or revoked device owns nothing. Anything the device asks of
   someone else's hardware (McCluster-hosted models, another person's GPU) is that operator's job, priced as usual:
   credits pay for other people's hardware, never your own. */
const NOT_OWNED_STATES = new Set(['quarantined', 'revoked']);
export function ownsDevice({ customerOrgId, node } = {}) {
  if (!customerOrgId || !node || node.org_id == null) return false;
  const labels = node.labels && typeof node.labels === 'object' ? node.labels : {};
  return String(node.org_id) === String(customerOrgId)
    && labels.enrolled_trust === 'owned'
    && !NOT_OWNED_STATES.has(String(node.state || '').toLowerCase());
}
/* which operator a job is, given who asked and the node that would run it: the customer's own enrolled device is
   `self`; anything else is the scheduler's classification (`otherwise`), which can never itself be `self` and falls
   back to the strictest, an independent contributor */
export function operatorFor({ customerOrgId, node, otherwise = 'contributor' } = {}) {
  if (ownsDevice({ customerOrgId, node })) return 'self';
  return otherwise !== 'self' && Object.prototype.hasOwnProperty.call(OPERATORS, otherwise) ? otherwise : 'contributor';
}

/* ---------- 6. POLICY (provisional; one place to argue with) ---------- */
export const POLICY = Object.freeze({
  /* what a provider is paid per verified NCU: 100 µ$ = $0.36 per reference-hour at full use */
  providerMicroUsdPerNcu: 100,
  networkMicroUsdPerGb: 10000,
  storageMicroUsdPerGbHour: 50,
  /* the gateway's margin, as compute_retail_microusd takes it. 3939 bps reproduces v1's (1 + 0.15 + 0.50) = 1.65×;
     the gateway's own default for resold models is 2500. Which applies to native compute is the owner's call
     (spec §12); until then this is provisional and nothing charges with it. */
  marginBps: 3939,
  /* the reserve is carved out of the margin, not added on top: 0.15 / (0.15 + 0.50) of it */
  reserveShareOfMargin: 0.2308,
  minimumChargeCredits: 1,
  surge: { target: 0.7, strength: 0.5 },
  /* verification is priced at one pooled network rate, the expected audit share across the whole network, so a
     customer never pays extra for landing on a new device; the pool absorbs probation and post-failure audits */
  audit: { pooledRate: 0.05, base: 0.03, newcomer: 0.25, probationJobs: 20, probationNcu: 3600, safety: 2, afterFailureJobs: 50 },
  holdback: { min: 0.1, max: 0.5, days: 7 },
  /* a pass counts in proportion to the value it verified: one full pass per reference-minute (60 NCU) of verified
     work, at most one per job; a failed audit always weighs ten */
  reputation: { priorPass: 2, priorFail: 2, failWeight: 10, ncuPerPass: 60, strikes: 3 },
  plausibility: { ceilingMargin: 1.25, benchmarkMargin: 1.5 },
  /* a device whose electricity-adjusted net is below this share of its gross is not offered work by default */
  viability: { minNetShare: 0.2 },
  microUsdPerMcc: 1000
});

/* ---------- 7. PRICE, THROUGH THE GATEWAY'S RULE ----------
       cost  = C_p + C_v + C_n + C_s     provider pay · pooled verification · network · storage   (the gateway's
                                         "upstream cost" for a job McCluster itself runs)
       retail = ceil( cost / (1 − marginBps/10,000) )                 = compute_retail_microusd(cost, marginBps)
       credits = max(1, ceil(retail / 1000))                          = what compute_settle_request charges
       charged = credits · 1000 µ$                                    what the customer actually pays
   The difference charged − cost is the margin pool; the reserve is its stated share, the platform keeps the rest
   (which also absorbs the credit rounding). Every line adds up to `charged`, to the micro-dollar. */
export function retailMicroUsd(costMicroUsd, marginBps) {
  const c = Math.max(0, Math.round(Number(costMicroUsd) || 0));
  if (c <= 0) return 0;
  const bps = Number(marginBps);
  if (!(bps >= 0 && bps < 10000)) throw new Error('invalid margin');
  return Math.ceil(c / (1 - bps / 10000));
}
export function creditsForMicroUsd(microUsd, minimum = POLICY.minimumChargeCredits) {
  return Math.max(minimum, Math.ceil(Math.max(0, Number(microUsd) || 0) / POLICY.microUsdPerMcc));
}

export function surgeMultiplier(utilization, policy = POLICY) {
  const U = Math.min(1, Math.max(0, Number(utilization) || 0)), { target, strength } = policy.surge;
  return 1 + strength * Math.max(0, U - target) / (1 - target);
}

export function quote({ kind, quantities, gbMoved = 0, gbHours = 0, utilization = 0, dataPolicy = 'confidential', operator } = {}, policy = POLICY) {
  const work = workNcu(kind, quantities);
  if (operator === 'self') return ownedQuote({ kind, work, dataPolicy });
  const mu = surgeMultiplier(utilization, policy);
  const lines = {
    provider: Math.round(work.ncu * policy.providerMicroUsdPerNcu * mu),
    verification: 0,
    network: Math.round(pos(gbMoved) * policy.networkMicroUsdPerGb),
    storage: Math.round(pos(gbHours) * policy.storageMicroUsdPerGbHour)
  };
  lines.verification = Math.round(lines.provider * policy.audit.pooledRate);
  const cost = lines.provider + lines.verification + lines.network + lines.storage;
  const retail = retailMicroUsd(cost, policy.marginBps);
  const credits = creditsForMicroUsd(retail, policy.minimumChargeCredits);
  const charged = credits * policy.microUsdPerMcc;
  lines.reserve = Math.round((charged - cost) * policy.reserveShareOfMargin);
  lines.margin = charged - cost - lines.reserve;
  return {
    version: VERSION, versions: VERSIONS, live: false, kind, work, surge: round(mu, 4), dataPolicy,
    verificationRate: policy.audit.pooledRate, marginBps: policy.marginBps,
    costMicroUsd: cost, retailMicroUsd: retail, credits, microUsd: charged, mcc: credits, usd: round(charged / 1e6, 6),
    minimumApplied: retail <= policy.microUsdPerMcc * policy.minimumChargeCredits && charged > retail,
    lines,
    split: Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, round(v / charged, 4)]))
  };
}

/* the quote for a job on the customer's own hardware (5b): the work is counted, nothing is priced */
function ownedQuote({ kind, work, dataPolicy }) {
  const lines = { provider: 0, verification: 0, network: 0, storage: 0, reserve: 0, margin: 0 };
  return {
    version: VERSION, versions: VERSIONS, live: false, kind, work, surge: 1, dataPolicy, operator: 'self',
    owned: true, metered: false, unlimited: true, verificationRate: 0, marginBps: 0,
    costMicroUsd: 0, retailMicroUsd: 0, credits: 0, microUsd: 0, mcc: 0, usd: 0, minimumApplied: false,
    lines, split: Object.fromEntries(Object.keys(lines).map(k => [k, 0])),
    reason: 'your own hardware: owning it is the credit, so nothing is reserved, charged or metered for billing'
  };
}

/* ---------- 8. WHAT A DEVICE EARNS ----------
   Pay comes from measured speed: an explicit measured S, or the device's per-workload profile weighted by the
   workload mix it serves. Without either, a known card gets a spec-sheet estimate, flagged `estimated` and never
   used for pay. Energy counts the hours the machine is on for the network: working at full power, waiting at idle
   power. Break-even is the electricity price at which full-time work earns nothing, independent of utilization. */
export function providerEarnings({ hardwareKey, speed, profile, mix, watts, idleWatts, kwhPriceUsd = 0.3, utilization = 1, reputation = 0.5, surge = 1, operator = 'contributor' } = {}, policy = POLICY) {
  const h = HARDWARE[hardwareKey];
  let S = pos(speed), source = S ? 'measured' : null;
  if (!S && profile && mix) {
    let w = 0, s = 0;
    for (const [k, share] of Object.entries(mix)) if (isBenchmarked(profile, k) && pos(share)) { s += share * profile[k].speed; w += share; }
    if (w > 0) { S = s / w; source = 'measured'; }
  }
  if (!S && h) { S = estimatedSpeed(hardwareKey); source = 'estimated'; }
  const W = pos(watts) || (h ? h.watts : 0), Wi = idleWatts == null ? (h ? h.idleWatts : 0) : count(idleWatts, 0);
  const u = clamp(utilization, 0, 1), price = pos(kwhPriceUsd);
  const grossFull = S * 3600 * policy.providerMicroUsdPerNcu * surge / 1e6;
  const grossPerHour = grossFull * u;
  const energyPerHour = (W * u + Wi * (1 - u)) / 1000 * price;
  const net = grossPerHour - energyPerHour;
  const o = op(operator);
  const netShare = grossPerHour > 0 ? net / grossPerHour : null;
  return {
    source, estimated: source === 'estimated', operator, payable: o.payable,
    speed: round(S || 0, 4), watts: W, idleWatts: Wi, utilization: u,
    grossPerHourUsd: round(grossPerHour, 4), energyPerHourUsd: round(energyPerHour, 4),
    netPerHourUsd: round(net, 4), netPer30DaysUsd: round(net * 24 * 30, 2),
    heldBackShare: o.holdback ? holdbackFraction(reputation, policy) : 0,
    profitable: net > 0,
    viable: netShare != null && netShare >= policy.viability.minNetShare,
    netShare: netShare == null ? null : round(netShare, 4),
    breakEvenKwhUsd: W > 0 && grossFull > 0 ? round(grossFull / (W / 1000), 4) : null,
    ncuPerJoule: W > 0 && S ? round(S / W, 6) : null
  };
}

/* a spec-sheet guess for a known card before its first benchmark: 35% of the lesser of its compute ceiling and
   twice its bandwidth ceiling, which puts the reference card at 1.0. Shown, labelled estimated, never paid on. */
export function estimatedSpeed(hardwareKey) {
  const c = ceilingNcuPerSecond(hardwareKey, 'compute'), m = ceilingNcuPerSecond(hardwareKey, 'memory');
  return c == null ? 0 : round(0.35 * Math.min(c, m * 2), 4);
}

/* ---------- 9. TRUST ----------
   Reputation weighs verified value, not job count: a pass counts min(1, NCU/60), so twenty penny jobs buy almost
   nothing, and a failed audit always weighs ten.
       r = (α₀ + p) / (α₀ + β₀ + p + 10·fails)        p = Σ min(1, NCU_job / 60)  (pass `passValue` = p)
   Probation ends only after both 20 verified jobs and one reference-hour (3,600 NCU) of verified work.
   Audit rate, a probability:
       ρ = min( 1 , max( ρ_base + (ρ_new − ρ_base)(1 − r) ,  k · E / (E + L) ) )
   where E is the provider's whole exposure, this job's pay plus every payout still unsettled in flight, and L the
   held-back balance that would be forfeited. A burst of concurrent leases raises E, and with it ρ. ρ is 1 during
   probation, after a failure, and for any job on a benchmark key the device has never been measured on.
   McCluster-hosted and owner machines skip probation and holdback but are still sampled at ρ_base. */
export function reputation({ passValue, fails = 0 } = {}, policy = POLICY) {
  const { priorPass, priorFail, failWeight } = policy.reputation;
  const p = pos(passValue);
  return round((priorPass + p) / (priorPass + priorFail + p + failWeight * pos(fails)), 4);
}
/* the value a list of passed jobs contributes: Σ min(1, NCU / ncuPerPass) */
export function passValue(passedJobsNcu = [], policy = POLICY) {
  return round(passedJobsNcu.reduce((a, n) => a + Math.min(1, pos(n) / policy.reputation.ncuPerPass), 0), 6);
}

export function holdbackFraction(r, policy = POLICY) {
  const { min, max } = policy.holdback;
  return round(min + (max - min) * (1 - clamp(r, 0, 1)), 4);
}

export function auditRate({ reputation: r = 0.5, operator = 'contributor', verifiedJobs = 0, verifiedNcu = 0, jobsSinceFailure = Infinity, benchmarked = false, jobPayoutMicroUsd = 0, inFlightMicroUsd = 0, heldBackMicroUsd = 0 } = {}, policy = POLICY) {
  const a = policy.audit, o = op(operator);
  if (operator === 'self') return { rate: 0, reason: 'your own hardware: nothing is sold and nobody is paid, so there is nothing to audit' };
  if (benchmarked !== true) return { rate: 1, reason: 'unbenchmarked: this device has no verified speed for this kind of work' };
  if (o.probation && (verifiedJobs < a.probationJobs || pos(verifiedNcu) < a.probationNcu))
    return { rate: 1, reason: 'probation: every job is checked until ' + a.probationJobs + ' jobs and ' + a.probationNcu + ' NCU have passed' };
  if (jobsSinceFailure < a.afterFailureJobs) return { rate: 1, reason: 'after a failed audit: every job is checked for ' + a.afterFailureJobs + ' jobs' };
  const byTrust = o.probation ? a.base + (a.newcomer - a.base) * (1 - clamp(r, 0, 1)) : a.base;
  const E = pos(jobPayoutMicroUsd) + pos(inFlightMicroUsd), L = o.holdback ? pos(heldBackMicroUsd) : 0;
  const floor = o.holdback && E > 0 ? Math.min(1, a.safety * E / (E + L)) : 0;
  const rate = Math.min(1, Math.max(byTrust, floor));
  return { rate: round(rate, 4), byTrust: round(byTrust, 4), deterrenceFloor: round(floor, 4), exposureMicroUsd: E,
    reason: floor > byTrust ? 'deterrence floor: too little is held back against what is in flight' : 'trust' };
}

/* the most a provider may have unsettled in flight so its audit rate stays at `targetRate`: the scheduler stops
   leasing past it.   k·E/(E + L) = ρ  ⇔  E = ρ·L / (k − ρ) */
export function exposureLimit({ heldBackMicroUsd = 0, targetRate = POLICY.audit.base }, policy = POLICY) {
  const k = policy.audit.safety, p = clamp(targetRate, 0, 1);
  return p >= k ? Infinity : Math.floor(p * pos(heldBackMicroUsd) / (k - p));
}

export function catchProbability(rate, n) { return round(1 - Math.pow(1 - clamp(rate, 0, 1), Math.max(0, n)), 6); }

/* expected value of faking everything in flight at once (negative = cheating loses money) */
export function cheatValue({ rate, jobPayoutMicroUsd = 0, inFlightMicroUsd = 0, heldBackMicroUsd = 0 }) {
  const p = clamp(rate, 0, 1), E = pos(jobPayoutMicroUsd) + pos(inFlightMicroUsd);
  return Math.round((1 - p) * E - p * pos(heldBackMicroUsd));
}

/* an auditor must be independent of the provider it checks: a different owner, payout identity, network (ASN and
   /24), and device. It is chosen only after the provider has submitted its result, by McCluster, so a provider
   cannot know in advance whether a job will be checked, or by whom. */
export function auditorEligible({ provider = {}, auditor = {} }) {
  const reasons = [];
  const same = (k) => provider[k] != null && auditor[k] != null && String(provider[k]) === String(auditor[k]);
  if (same('ownerId')) reasons.push('same owner');
  if (same('payoutId')) reasons.push('same payout identity');
  if (same('asn')) reasons.push('same network operator (ASN)');
  if (same('subnet24')) reasons.push('same /24 subnet');
  if (same('deviceId')) reasons.push('same device');
  return { eligible: reasons.length === 0, reasons };
}

/* ---------- 10. HOW A RESULT IS CHECKED ----------
   Integrity, not freshness: each result is committed as SHA-256(job id ‖ nonce ‖ output), which proves it was not
   altered after submission, nothing more (anyone can hash a copied answer). Freshness comes from the job's own
   inputs (per-job nonces and seeds baked into the input, canaries with known answers) and from independent audits. */
export const VERIFICATION = Object.freeze({
  llm: { method: 'likelihood audit + re-runs + canaries', provisional: true, conclusive: false, detail: 'the auditor scores the returned tokens under the claimed model in one prompt pass, far cheaper than generating them. A substitute model can sometimes write plausible text, so a likelihood score is a screen, never proof of which model ran: a low score sends the job to a full re-run, and re-runs and canaries keep running alongside it', threshold: 'provisional: mean token log-likelihood within 0.15 nats of the auditor\'s own sample, to be calibrated per model family, tokenizer, quantization and sampling setting before it decides anything' },
  embedding: { method: 're-run and compare', detail: 'cosine similarity of every vector against the auditor\'s', threshold: 'cosine ≥ 0.999' },
  diffusion: { method: 're-run with the same seed', detail: 'structural similarity of the two images', threshold: 'SSIM ≥ 0.97' },
  transcription: { method: 're-run and compare', detail: 'word error rate between the two transcripts', threshold: 'WER ≤ 2%' },
  training: { method: 'checkpoint spot-check', detail: 're-run a random slice of steps from the last checkpoint and compare the loss', threshold: 'loss within 1%' },
  render: { method: 're-render a random tile', detail: 'pixel difference on a tile the provider could not predict', threshold: 'PSNR ≥ 40 dB' },
  generic: { method: 're-run and compare', detail: 'exact output hash for deterministic jobs', threshold: 'hashes equal' }
});

/* ---------- 11. SETTLEMENT: BALANCED, AND ONLY ONE WAY OUT OF EACH STATE ----------
   Three outcomes, never mixed:
   - settle: a verified job. The customer's charge goes to the provider (contributors: available + held back;
     McCluster-hosted and owner machines: an internal cost line, nothing payable), the verification pool, network,
     reserve and platform.
   - voidJob: a job rejected or failed before settlement. Nothing is posted; the customer's reserved credits are
     released (compute_settle_request with status failed / rejected already does that).
   - clawback: a settled job that later fails an audit. Every line of its settlement is reversed exactly (the
     customer is refunded in full), and the provider's held-back balance is forfeited to the reserve. A reversed
     `provider:available` that was already paid becomes what the provider owes.
   Auditors are paid from the verification pool when they run an audit (payAuditor). Nothing here is posted. */
function balanced(jobId, entries, extra) {
  const balance = entries.reduce((a, e) => a + e.amount, 0);
  if (balance !== 0) throw new Error('unbalanced settlement for ' + jobId + ': ' + balance);
  return { jobId, entries, balanced: true, ...extra };
}

export function settle({ jobId, quoteResult, holdback = 0.5, operator = 'contributor' }) {
  const q = quoteResult, o = op(operator);
  /* a priced job can never be settled as owned hardware, and an owned job never pays anyone */
  if ((operator === 'self') !== (q && q.owned === true)) {
    throw new Error('operator and quote disagree for ' + jobId + ': only an owned-hardware quote settles as self, and only as self');
  }
  if (operator === 'self') return balanced(jobId, [], { outcome: 'owned', operator, usageNcu: q.work.ncu, credits: 0, live: false });
  const held = o.holdback ? Math.round(q.lines.provider * clamp(holdback, 0, 1)) : 0;
  const providerEntries = o.payable
    ? [{ account: 'provider:available', amount: q.lines.provider - held }, { account: 'provider:held', amount: held }]
    : [{ account: 'cost:' + operator, amount: q.lines.provider }];
  return balanced(jobId, [
    { account: 'customer', amount: -q.microUsd },
    ...providerEntries,
    { account: 'verification:pool', amount: q.lines.verification },
    { account: 'network', amount: q.lines.network + q.lines.storage },
    { account: 'reserve', amount: q.lines.reserve },
    { account: 'platform', amount: q.lines.margin }
  ], { outcome: 'settled', operator, live: false });
}

export function voidJob({ jobId, quoteResult, reason = 'failed before settlement' }) {
  return { jobId, entries: [], balanced: true, outcome: 'void', reason, releaseCredits: quoteResult ? quoteResult.credits : 0, live: false };
}

export function clawback({ jobId, settlement, forfeitHeldMicroUsd = 0 }) {
  if (!settlement || settlement.outcome !== 'settled') throw new Error('only a settled job can be clawed back');
  const reversed = settlement.entries.map(e => ({ account: e.account, amount: -e.amount }));
  const F = Math.max(0, Math.round(Number(forfeitHeldMicroUsd) || 0));
  const forfeiture = F ? [{ account: 'provider:held', amount: -F }, { account: 'reserve', amount: F }] : [];
  return balanced(jobId, [...reversed, ...forfeiture], { outcome: 'clawed back', live: false });
}

export function payAuditor({ auditId, amountMicroUsd, operator = 'contributor' }) {
  if (operator === 'self') throw new Error('your own hardware is never an auditor: an audit checks someone else\'s work');
  const a = Math.max(0, Math.round(Number(amountMicroUsd) || 0)), o = op(operator);
  return balanced(auditId, [
    { account: 'verification:pool', amount: -a },
    { account: o.payable ? 'provider:available' : 'cost:' + operator, amount: a }
  ], { outcome: 'audit paid', live: false });
}

/* NO SILENT SUBSIDY: what a job really cost McCluster against what it was charged. When the actual cost (for
   example a probation device audited at 100%) exceeds the charge, the job needs an explicit approval. */
export function realized({ quoteResult, actualCostMicroUsd }) {
  const margin = quoteResult.microUsd - Math.max(0, Math.round(Number(actualCostMicroUsd) || 0));
  return { chargedMicroUsd: quoteResult.microUsd, actualCostMicroUsd: Math.round(Number(actualCostMicroUsd) || 0), marginMicroUsd: margin, subsidy: margin < 0, requiresApproval: margin < 0 };
}

/* ---------- 12. RECEIPT: WHAT A SETTLED JOB KEEPS FOREVER ----------
   One receipt per lease attempt, with the quote it was priced from, the balanced entries and every version.
   `settlement_id` is the unique accounting transaction; `idempotency_key` (lease id : attempt) is what the ledger
   must hold unique, so the same attempt can never settle twice. The engine stamps; it does not store. */
export function receipt({ quoteId, settlementId, leaseId, attempt = 1, quoteResult, settlement, measuredNcu, benchmark, audit = null, operator = 'contributor' }) {
  if (!quoteId || !settlementId) throw new Error('a receipt needs its quote_id and settlement_id');
  if (!leaseId) throw new Error('a receipt needs the lease it settles');
  if (!settlement || !settlement.balanced) throw new Error('a receipt needs a balanced settlement');
  const v = quoteResult && quoteResult.versions ? quoteResult.versions : VERSIONS;
  return {
    quote_id: String(quoteId), settlement_id: String(settlementId),
    idempotency_key: String(leaseId) + ':' + Math.max(1, Math.floor(pos(attempt, 1))),
    engine_version: v.engine, pricing_version: v.pricing, reference_device_version: v.referenceDevice,
    benchmark_version: v.benchmark, audit_policy_version: v.auditPolicy,
    outcome: settlement.outcome || 'settled', operator, data_policy: quoteResult.dataPolicy || 'confidential',
    kind: quoteResult.kind, quoted_ncu: quoteResult.work.ncu, measured_ncu: measuredNcu == null ? null : round(pos(measuredNcu), 6),
    benchmark_key: benchmark || null, credits: quoteResult.credits, price_micro_usd: quoteResult.microUsd,
    lines: quoteResult.lines, entries: settlement.entries, audit, live: false
  };
}

/* ---------- helpers ---------- */
function clamp(v, lo, hi) { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; }
function round(v, d) { const f = 10 ** d; return Math.round(v * f) / f; }
export const usd = microUsd => microUsd / 1e6;
