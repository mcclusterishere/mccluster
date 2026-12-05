# ComputeOS economics v1.3

**Status:** this is the proposed canonical economics for McCluster's 2027–2030 compute economy. The engine and tests are in the repo.

- **Nothing is live.** No ComputeOS price charges anyone. Quotes are published read-only. The settlement functions build ledger entries but nothing posts them.
- **Every economic parameter is provisional** until one calibration and financial review.
- **Production settlement is not approved.**
- **Real-money payouts are disabled.**
- **Ledger tables** are proposed only, not written or applied.

**Approval boundaries (owner, 2026-12-05):**

| Component | Decision |
| --- | --- |
| NCU architecture | Approved as a concept |
| Shared economics engine | Approved |
| Worker quote API | Approved |
| Control Compute app | Approved |
| Contributor earnings calculator | Approved |
| Ledger schema | Review before any migration |
| Automated settlement | Pending |
| External contributor enrollment | Pending |
| Real-money payouts | Disabled |
| Production economic parameters | Pending calibration |
| Owned hardware is the credit (§6b) | Owner direction, 2026-12-05. Engine and quote API done; enforcing it on real leases waits for compute enrollment (`supabase/pending/compute_owner_enrollment_v1.sql`) |

**What this does and doesn't prove.** The engine and calculator demonstrate the economic model. They do not yet show that every workload can be independently verified, or that every contributor can reliably earn the projected amounts. Proving that is the next engineering milestone.

**The goal is one economic system** that accounts for McCluster-hosted compute (OVH Core), the owner's own machines and, later, independently operated contributor GPUs, without losing financial or execution integrity.

ComputeOS should be **an exchange for verified computational work, not a marketplace for GPU-hours**:
- A contributor enrolls a device, lets McCluster benchmark it, chooses when it's available, and sees transparent earnings. They don't need to know CUDA or model architecture.
- A customer buys a computational outcome, without needing to know which machine produced it.

**Engine:** `js/compute/economics.mjs` is the one copy of the math. The Worker quotes with it, and Control's Compute app draws with it.
**Tests:** `scripts/test/compute-economics.test.mjs` (40 property tests) and `workers/mccluster/test/compute-economics-routes.test.mjs`.

## Revision history

**v1.1 (owner review):**
- The audit rate is a probability, capped at 1.
- Batching applies to both language-model phases.
- The likelihood audit is a screen, not proof.
- Speed is stored per workload.
- Five economic versions on every quote and receipt.

**v1.2 (Gemini audit, reviewed and reproduced; owner direction):**

| # | Change | Section |
| --- | --- | --- |
| 1 | An unbenchmarked kind of work is audited at 100%. v1.1 claimed this but the code didn't do it. | §5 |
| 2 | Pricing goes through the gateway's existing rule and whole credits, not a parallel 1.65× multiplier. | §3 |
| 3 | Verification is priced at one pooled network rate, so a new device never surcharges a customer. | §3, §5 |
| 4 | Reputation and probation weigh verified value, not job count. | §5 |
| 5 | The deterrence floor counts everything a provider has in flight, and exposure is capped. | §5 |
| 6 | Settlement has three outcomes: settle, void and clawback. Auditors are paid from the verification pool. | §7 |
| 7 | One economy, three operators (hosted, owner, contributor), and data-policy routing. | §6 |
| 8 | Auditors must be independent of the provider and are chosen after submission. | §5 |
| 9 | Work fixes: zero means zero, mixture-of-experts active parameters, KV-cache traffic. | §1 |
| 10 | Earnings fixes: utilization-independent break-even, idle power, the measured vs estimated source, and a viability threshold. | §4 |
| 11 | Hardware ceilings use one stated basis, and Core's GPU names map to the table. | §2 |
| 12 | Corrected two overclaims: what the result hash proves, and which payout path exists. | §8, §9 |

**v1.3 (owner direction, 2026-12-05): owning the hardware is the credit.**

> "When you buy your own hardware and install this OS onto it, it's literally gonna be unlimited credits. … The fact
> that you own this is the credit."

| # | Change | Section |
| --- | --- | --- |
| 1 | A fourth operator, `self`: work a customer runs on a device enrolled to their own org costs nothing and is never metered for billing. | §6b |
| 2 | Ownership comes from enrollment (`org_id` and `labels.enrolled_trust = 'owned'`, stamped by `compute_enroll_once`), never from the caller. A quarantined or revoked device owns nothing. | §6b |
| 3 | An owned job settles with no money moving. A priced job can never settle as owned, and an owned job never pays anyone. | §7 |
| 4 | Own hardware is never audited and is never an auditor. Confidential data may always run on it. | §5, §6 |
| 5 | The quote API answers `operator: "self"` with a zero quote and says that ownership is checked when the job is leased. | §6b |

## 1. The unit: NCU

**1 NCU (normalized compute unit) = one second of work by the McCluster Reference Device (MRD-1).** MRD-1 is defined by two sustained rates, not by a product name:

| Rate | Value | Symbol |
| --- | --- | --- |
| Dense half-precision tensor work | 82.6 TFLOP/s | `F_ref` |
| Memory traffic | 705.6 GB/s | `B_ref` |

These are what an RTX 4090 sustains in practice: about 50% of its FP32-accumulate tensor peak and about 70% of its bandwidth. The unit never drifts when a card is discontinued.

A job's NCU comes from the work it proves it did, using the roofline model. A phase lasts as long as its slower limit, and a phase with nothing to do costs nothing:

```
t_ref(phase) = max( FLOPs / F_ref ,  bytes / B_ref )          NCU(job) = Σ t_ref(phase)
```

| Workload | FLOPs and bytes | Proven by |
| --- | --- | --- |
| Language model | See below. | The tokens in the result |
| Embeddings | 2·N·tokens FLOPs | The vectors |
| Diffusion | 0.096 reference-seconds per (B params · megapixel · step · image), calibrated | The image's pixels and the step count |
| Speech to text | 0.013 reference-seconds per (B params · audio second), calibrated | The audio length |
| Training | 6·N·tokens FLOPs (forward + backward) | Checkpoint spot-check |
| Rendering | The scene's cost, measured once on a reference device | Tile re-render |
| Custom | Declared FLOPs and bytes | Redundant run |

**Language models:**

| Phase | FLOPs | Bytes |
| --- | --- | --- |
| Prompt (only if there is one) | 2·Nₐ·tokens_in | min(all weights, active weights · tokens_in) / batch |
| Each output token | 2·Nₐ | active weights / batch + context · KV bytes per token |

- **N and Nₐ.** N is the whole model. Nₐ is the part each token activates. A mixture-of-experts model activates only some of its experts per token; for a dense model Nₐ = N. Without this, a 235B model that activates 22B per token would be charged as if every token used all 235B.
- **Batch.** `batch` is set by McCluster's scheduler and recorded on the lease, never by the provider. The weight read of each step is shared by the batch, in both phases.
- **KV cache.** A request's KV cache is its own, so its reads are never divided by the batch. Long contexts pay for them.
- **Zero means zero.** Zero tokens, zero images or zero seconds cost nothing. A missing images count still means one image.

**Why this answer and not GPU-hours.** A GPU-hour pays for claimed time, and a provider can always claim more time. NCU pays for output. A slow card takes longer for the same NCU and earns the same per job.

## 2. Devices: measured performance, physical ceilings

**Speed is measured, never declared, and kept per workload:**

```
S[key] = verified NCU ÷ server-observed wall time, over that key's runs     key = workload class | precision | batch bucket
```

Batch buckets are 1, 2–7, 8–31 and 32+. A card that is fast on compute-bound work can be slow on memory-bound work, and precision and batch change both. So one number would hide what matters.

A job is judged against the speed for its own key. A key the device has never been benchmarked on has no speed, and that job is audited at 100% (§5).

**The hardware table is a ceiling, never a price input.** It answers one question: is a claimed speed physically impossible? It uses one basis for every card:

- The highest dense FP16 tensor rate the card allows in any accumulate mode (FP32 where it has no tensor cores).
- Peak memory bandwidth, memory size and board power, from public spec sheets.

On GeForce cards, FP16-accumulate is twice the FP32-accumulate rate. Data-centre cards run both at full rate. So an RTX 4090 (330) sits above an A100 (312) in this table: at FP16-accumulate peak it really can, briefly. Halving GeForce figures would flag honest cards. These are deliberately the highest numbers, because they exist to rule out the impossible.

```
S_max(compute) = TFLOPs_device / F_ref        S_max(memory) = GB/s_device / B_ref
```

A result faster than 1.25 × the ceiling, or 1.5 × the device's own benchmark for that key, is flagged.

**Core's names map to the table.** `hardwareKeyFor()` maps the vendor names in Core's inventory (`core/src/compute/hardware.mjs`) to rows. An unmapped card, such as an RTX 5070 Ti, any AMD card today, or a "Ti" variant of a listed card, is never guessed at. It has no ceiling and no estimate, and is fully audited until its own benchmarks exist.

**Before its first benchmark,** a known card is estimated at 0.35 · min(compute ceiling, 2 × memory ceiling), which puts the reference card at 1.0. The estimate is labelled `estimated` and never sets pay.

## 3. Price, through the gateway's existing rule

**The platform already prices compute one way.** `compute_retail_microusd` (`supabase/migrations/20260913032256`) is the rule:

```
retail  = ceil( upstream_cost / (1 − margin_bps / 10,000) )
credits = max(1, ceil(retail / 1000))                   charged by compute_reserve_credits / compute_settle_request
```

ComputeOS uses that same rule. It does not add a second formula. A job McCluster runs itself supplies the gateway's "upstream cost" as its own cost lines:

```
C_p  = NCU · r_p · μ             provider pay           r_p = 100 µ$/NCU  ($0.36 per reference-hour)
C_v  = ρ_pool · C_p              verification           ρ_pool = 5%: one pooled network rate
C_n  = GB moved · $0.01          network
C_s  = GB-hours · $0.00005       storage
cost = C_p + C_v + C_n + C_s
retail  = ceil( cost / (1 − marginBps/10,000) )         = compute_retail_microusd(cost, marginBps)
credits = max(1, ceil(retail / 1000))
charged = credits · 1000 µ$                             what the customer actually pays
```

The margin pool is `charged − cost`. The **reserve** is a stated share of that pool (θ/(θ+m) = 23.08%), and the **platform** keeps the rest, including the credit rounding. Every line adds up to `charged`, to the micro-dollar.

**Reconciling with live pricing.** These are the decisions before ComputeOS pricing touches any customer transaction:

| | Gateway today (resold models) | ComputeOS (provisional) |
| --- | --- | --- |
| Formula | `ceil(cost / (1 − bps))` | The same |
| Margin | `target_margin_bps` default 2500 (25% of price, 1.33× cost) | `marginBps` 3939 (39.4% of price, 1.65× cost, which reproduces v1) |
| Credits | Whole credits, ceil, minimum 1 | The same, so a 980 µ$ job is charged 1 credit = 1000 µ$ |
| Reserve | None | Carved from the margin, not added on top |

**Allocation vs multipliers.** The margin is the *mechanism*: 3939 bps of the price. The **revenue allocation** is the *result*, each line's share of what the customer pays. On a large language-model job that is about **57% provider, 3% verification, 9% reserve and 31% McCluster**, near the blueprint's 60/30/10 *target*. The receipt records the allocation that actually happened. On very small jobs the 1-credit minimum dominates the split.

**Verification is pooled.** v1.1 priced checking at the node's own audit rate, so landing on a device in probation (audited at 100%) nearly doubled the customer's price (980 → 1,903 µ$). v1.2 prices it at one network-wide rate, ρ_pool = 5% of provider pay. The pool pays every audit, including probation and post-failure audits (§7). Whether the pool covers its costs is reported (§11, "no silent subsidy"), never passed to an unlucky customer.

**Surge** applies only to a busy workload class, and the provider's pay rises with it. It is bounded between 1 and 1.5:

```
μ = 1 + 0.5 · max(0, U − 0.7) / 0.3
```

**Example.** An 8B model at 4-bit, with 500 tokens in and 1,000 out on one stream:

- **Work:** 5.77 NCU, memory-bound.
- **Cost:** 606 µ$ (provider 577 and verification 29).
- **Retail:** 1,000 µ$, so the charge is **1 credit = $0.001**.
- **Allocation:** reserve 91 µ$ and McCluster 303 µ$.

## 4. What a contributor earns, net of electricity

Pay comes from measured speed: an explicit measured S, or the device's per-key profile weighted by the workload mix it serves. Without either, a known card gets the spec-sheet estimate, flagged `estimated`.

```
gross/hour  = S · 3600 · r_p · μ · u
energy/hour = (W_work · u + W_idle · (1 − u)) / 1000 · $/kWh          the machine is on for the network the whole hour
net         = gross − energy
break-even $/kWh = (S · 3600 · r_p · μ) / (W_work / 1000)             independent of utilization
viable      = net ≥ 20% of gross
```

A device that is not viable is not offered work by default, and its owner can see why.

At $0.30/kWh (Connecticut-like), running full time on spec-sheet estimates:

| Card | S (NCU/s) | Net per 30 days | Break-even $/kWh | Viable |
| --- | --- | --- | --- | --- |
| RTX 5090 | 1.78 | ≈ $336 | 1.11 | Yes |
| RTX 4090 | 1.00 | ≈ $162 | 0.80 | Yes |
| RTX 3060 12 GB | 0.22 | ≈ $19 | 0.46 | Yes |
| Quadro K2200 | 0.006 | **loses ≈ $13** | 0.03 | No |

Only independent contributors are paid out. McCluster-hosted and owner machines are internal cost (§6).

## 5. Why cheating loses money

| What a cheater tries | What stops it |
| --- | --- |
| Claim more time | Pay is per verified output, not time. |
| Claim a faster or different GPU | Speed is measured per workload by the server. A speed above physics, or above the device's own benchmark for that key, is flagged. |
| Run work the device was never benchmarked on | That job is audited at 100%. |
| Return made-up or cheaper output | Audits re-run a share of jobs on an independent machine. Canaries are jobs with known answers, indistinguishable from real work. |
| Run a smaller model and claim a bigger one | The likelihood screen, then a full re-run (§8). |
| Farm reputation with tiny jobs | Reputation and probation weigh verified value, not job count. |
| Take many leases at once, then cheat on all of them | The deterrence floor counts everything in flight, and the scheduler caps exposure. |
| Audit yourself, or a friend | Auditors must be independent and are chosen after submission. |
| Many fake identities | Probation with every job checked until 20 jobs *and* one reference-hour of work pass. Holdback starts at 50%. Payouts need a verified payout identity. |

**Reputation weighs verified value.** A pass counts in proportion to the work it verified: min(1, NCU/60), one per reference-minute and at most one per job. A failed audit always weighs ten:

```
r = (2 + p) / (4 + p + 10·fails)          p = Σ min(1, NCU_job / 60)
```

Twenty penny jobs now buy reputation ≈ 0.50, not 0.92.

**Holdback** is the share of each payout that waits 7 days. It is what a cheater forfeits:

```
h = 0.10 + 0.40·(1 − r)
```

**Audit rate**, a probability:

```
ρ = min( 1 , max( 0.03 + 0.22·(1 − r) ,  2 · E / (E + L) ) )
```

- **E** is the provider's whole exposure: this job's pay plus every payout still unsettled in flight.
- **L** is the held-back balance it would forfeit.

Faking everything in flight is worth (1 − ρ)·E and costs ρ·L, which is negative whenever ρ > E/(E + L). The factor 2 is a safety margin. The tests check across reputations, job sizes, in-flight amounts and balances that faking is never profitable at the engine's own rate.

**ρ = 1** during probation, for 50 jobs after a failure, and for any job on a benchmark key the device has never been measured on. `benchmarked` must be stated explicitly; it is never assumed.

**Exposure cap.** The scheduler stops leasing to a provider once its unsettled exposure would push ρ above the base rate:

```
E_max = ρ · L / (2 − ρ)
```

At ρ = 3% and 200 MCC held back, that is about 3 MCC in flight.

**Auditor independence.** An auditor must differ from the provider in owner, payout identity, network operator (ASN), /24 subnet and device. McCluster picks it only after the provider has submitted its result, so a provider cannot know in advance whether a job will be checked, or by whom. McCluster-hosted machines are the referees for disputes.

**Compounding.** The chance of being caught at least once in n fakes is `1 − (1 − ρ)^n`. At 5%, 60 fakes are caught 95% of the time.

## 6. One economy: operators and data

The same ledger entries settle a job on any machine. The operator decides only who is paid, what is held back, whether probation applies, and what data the machine may see.

| Operator | Paid out | Holdback | Probation | Role |
| --- | --- | --- | --- | --- |
| McCluster-hosted (OVH Core) | No: internal cost | No | No (sampled at 3%) | Dispute referee |
| The owner's own machines | No: internal cost | No | No (sampled at 3%) | |
| Independent contributor | Yes, once payouts are approved | Yes | Yes | |
| Your own hardware (`self`, §6b) | Nothing to pay: nothing is charged | No | No | Never audited, never an auditor |

**Data policy decides where a job may run.** `confidential` is the default and runs only on the customer's own hardware, McCluster-hosted machines and owner machines. A customer must choose `public` before a job can reach an independent contributor's GPU. Private prompts never go to third-party machines unless the customer chooses that.

## 6b. Owning the hardware is the credit

Credits pay for other people's hardware, never your own. When the customer owns the device that runs their job, the job is `self`:

- **Price:** 0 credits. No minimum charge, margin, reserve, verification, network or storage line.
- **Metering:** none for billing. The work is still counted in NCU so the owner can see what their machine did.
- **Settlement:** no entries. The outcome is `owned`, with the usage recorded.
- **Audit:** none. Nothing is sold and nobody is paid.

**Ownership is proven, never claimed.** A device is the customer's own only when all of these hold (`ownsDevice()` in the engine):

1. Its `org_id` is the customer's org.
2. `labels.enrolled_trust` is `owned`. That label is stamped when the device enrolls with a one-time credential issued to that org (`compute_enroll_once`).
3. Its state is not `quarantined` or `revoked`.

The scheduler's own classification can never declare `self` (`operatorFor()`). A public quote with `operator: "self"` shows the price as zero but verifies nothing. Ownership is checked when a job is leased.

**What stays priced:** anything the device asks of someone else's hardware. That includes McCluster-hosted models, another person's GPU, and hosted storage or egress. These are that operator's jobs, priced as in §3.

**Not yet wired to real leases.** The engine and the quote API implement the rule. Applying it to real leases waits for compute enrollment (`supabase/pending/compute_owner_enrollment_v1.sql`) and the scheduler change that calls `operatorFor()`. Both need owner approval before they reach production.

## 7. Settlement: three outcomes, always balanced

| Outcome | When | Entries |
| --- | --- | --- |
| `settle` | A verified job | See the table below |
| `voidJob` | Rejected or failed **before** settlement | None. The customer's reserved credits are released, which is what `compute_settle_request` with status failed/rejected already does. |
| `clawback` | A settled job that **later** fails an audit | Every line of its settlement is reversed exactly, so the customer is made whole. The provider's held-back balance is forfeited to the reserve. A reversed `provider:available` that was already paid becomes what the provider owes. |

**A settled job's entries:**

| Account | Gets |
| --- | --- |
| `customer` | −charged |
| `provider:available` / `provider:held` (contributor) or `cost:hosted` / `cost:owner` | C_p, split by holdback for contributors |
| `verification:pool` | C_v |
| `network` | C_n + C_s |
| `reserve` | The stated share of the margin pool |
| `platform` | The rest of the margin |

**Auditors** are paid from the verification pool when they run an audit (`payAuditor`): the pool goes down by the amount, and the auditor's account (or internal cost) goes up by the same amount.

Every function refuses to return an unbalanced entry set. `realized()` reports each job's actual margin. A job whose actual cost exceeds its charge is flagged as needing approval, because McCluster never subsidizes silently.

## 8. How a result is checked

| Workload | Method | Pass |
| --- | --- | --- |
| Language model | **Likelihood screen + re-runs + canaries.** The auditor scores the returned tokens under the claimed model in one prompt pass. A low score sends the job to a full re-run. | Provisional: mean token log-likelihood within 0.15 nats of the auditor's own sample. Not yet calibrated. |
| Embeddings | Re-run | Cosine ≥ 0.999 |
| Diffusion | Re-run with the same seed | SSIM ≥ 0.97 |
| Speech to text | Re-run | WER ≤ 2% |
| Training | Re-run a random slice of steps from the last checkpoint | Loss within 1% |
| Rendering | Re-render a tile the provider could not predict | PSNR ≥ 40 dB |
| Custom | Re-run | Equal hashes |

- **The likelihood score is a screen, never proof of which model ran.** A substitute model can sometimes write plausible text. Re-runs and canaries keep running alongside it, and the threshold must be calibrated per model family, tokenizer, quantization level and sampling setting before it decides anything.
- **The result hash proves integrity, not freshness.** SHA-256(job id ‖ nonce ‖ output) proves a result was not altered after submission, and nothing more: anyone can hash a copied answer. Freshness comes from per-job nonces and seeds baked into the job's inputs, from canaries, and from independent audits.

## 9. What it builds on, and what it doesn't yet

- **Devices:** `ops_compute_nodes`, Ed25519-enrolled with inventory. Core: `core/src/compute/`.
- **Jobs:** `ops_compute_tasks` and `ops_compute_leases` through `compute_transition_lease_v2`, with attempt fencing and lease-token hashes. Server-observed lease timing is where S comes from.
- **Credits and pricing:** `compute_retail_microusd`, `compute_credits_for_microusd`, `compute_reserve_credits`, `compute_settle_request`, `api_credit_ledger`, and the Worker's `/v1/compute/*`.
- **Payouts: none yet for compute.** Stripe Connect onboarding (`action-connect.js`) is the existing rail. The only payout-intent table, `action_creator_payout_intents` (`20261010011154`), requires an `action_clip_earnings` row, so it is for clip campaigns only. Compute needs its own payout path. That is part of the ledger schema review, not something to bend an existing table into.

## 10. Estimates, measurements and money

| Kind | What it is | Where it appears |
| --- | --- | --- |
| **Estimate** | From a spec sheet: `estimatedSpeed`, and every figure in the Earn tab unless the device has measurements | Labelled "simulated" / `estimated`. Never sets pay. |
| **Measurement** | Verified benchmark speed per key, and each job's verified NCU | Receipts, trust records, plausibility |
| **Money** | Ledger lines in µ$, only once settlement is approved | Nowhere yet: everything is `live: false` |

## 11. Before this goes to production (owner, 2026-12-05)

| # | Requirement | Engine status |
| --- | --- | --- |
| 1 | Estimates vs measurements, shown and labelled | Done: `source`, `estimated` |
| 2 | Economic versioning: `engine_version`, `pricing_version`, `reference_device_version`, `benchmark_version`, `audit_policy_version`, `quote_id`, `settlement_id` | Done in `receipt()`. Ledger columns pending schema review. |
| 3 | Provider profitability threshold | Done: `viable`, net ≥ 20% of gross |
| 4 | Failed, interrupted and disputed jobs | Failed: `voidJob`. Settled then failed: `clawback`. Interrupted: charge only verified checkpointed work (pending). Disputed: held until a hosted referee decides (pending). |
| 5 | No double settlement | `idempotency_key` = lease : attempt. The ledger must hold it unique (pending). |
| 6 | Provider earnings statement: gross, deductions, held, available | Inputs exist. The statement view is pending. |
| 7 | Simulated vs withdrawable | Done in the UI, and `live: false` everywhere |
| 8 | No silent subsidy | Done: `realized()` flags it |
| 9 | Reconcile with live pricing | Done in method (§3). The margin decision is pending (§12). |
| 10 | Calibration and financial review | Pending |

## 12. Open decisions for the owner

- **Margin for native compute:** 2500 bps (the gateway's default, 1.33× cost) or 3939 bps (v1's 1.65×). Until then 3939 is provisional and charges no one.
- **Provider rate:** `r_p` = 100 µ$/NCU, or $0.36 per reference-hour.
- **Pooled verification rate:** 5% of provider pay.
- **Viability threshold:** net ≥ 20% of gross.
- **Holdback:** 7 days.
- **Payout path and identity:** a compute payout path on Stripe Connect. Payouts stay off until the contributor model and its legal review exist.
- **Owned devices and the network (v1.3):** should an owner's device earn credits for the network jobs it runs while idle, so that owning hardware also pays for the work it can't do itself? This would go through the contributor path, so it waits on external contributor enrollment.
- **Calibration:**
  - Diffusion and speech constants, on the reference machine.
  - The likelihood threshold, per model family.
  - Idle-power figures, per card.
