# ComputeOS economics v1.1

**Status:** proposed canonical economics for McCluster's 2027–2030 compute economy. Engine and tests are in the repo. Every economic parameter is **provisional** until one calibration and financial review. Production settlement is **not approved**. Real-money payouts are **disabled**. Ledger tables are proposed, not written or applied.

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

**What this does and doesn't prove.** The engine and calculator demonstrate the economic model. They do not yet show that every workload can be independently verified, or that every contributor can reliably earn the projected amounts. Proving that is the next engineering milestone.

**v1.1 changes (from the owner's review):**
1. The audit rate is written as a probability, capped at 1.
2. Batching is shown to apply to the prompt phase as well as generation.
3. The likelihood audit is a provisional screen, not proof.
4. Device speed is stored per workload class, precision and batch.
5. Every quote and receipt carries five versions plus a quote ID and a settlement ID.

ComputeOS should become **an exchange for verified computational work, not a marketplace for GPU-hours**:
- A contributor enrolls a device, lets McCluster benchmark it, chooses when it's available, and sees transparent earnings. They don't need to know CUDA or model architecture.
- A customer buys a computational outcome, without needing to know which machine produced it.
**Engine:** `js/compute/economics.mjs` is the one copy of the math. The Worker prices with it, and Control's Compute app draws with it.
**Tests:** `scripts/test/compute-economics.test.mjs`.

ComputeOS is product one of the 2027–2030 plan. Anyone can contribute GPU time. Anyone can buy verified compute with the credits the platform already sells. McCluster runs the scheduling, accounting, verification and payouts.

This document is the economics: what a unit of compute is, what it costs, what a contributor earns, and why cheating loses money. It builds only on what exists (section 8). It adds no second scheduler, credit system or ledger.

## 1. The unit: NCU

**1 NCU (normalized compute unit) = one second of work by the McCluster Reference Device (MRD-1).** MRD-1 is defined by two sustained rates, not by a product name:

| Rate | Value | Symbol |
| --- | --- | --- |
| Dense half-precision tensor work | 82.6 TFLOP/s | `F_ref` |
| Memory traffic | 705.6 GB/s | `B_ref` |

These are what an RTX 4090 sustains in practice: about 50% of its FP32-accumulate tensor peak and about 70% of its bandwidth. The unit never drifts when a card is discontinued.

A job's NCU is computed from the work it proves it did, with the roofline model. A phase lasts as long as its slower limit:

```
t_ref(phase) = max( FLOPs / F_ref ,  bytes / B_ref )          NCU(job) = Σ t_ref(phase)
```

| Workload | FLOPs and bytes | Proven by |
| --- | --- | --- |
| Language model | Prompt: 2·N·tokens_in FLOPs and (N·bits/8)/batch bytes (one read of the weights, shared by the batch). Each output token: 2·N FLOPs and (N·bits/8)/batch bytes. | The tokens in the result |
| Embeddings | 2·N·tokens FLOPs | The vectors |
| Diffusion | 0.096 reference-seconds per (B params · megapixel · step), calibrated | The image's pixels and the step count |
| Speech to text | 0.013 reference-seconds per (B params · audio second), calibrated | The audio length |
| Training | 6·N·tokens FLOPs (forward + backward) | Checkpoint spot-check |
| Rendering | The scene's cost, measured once on a reference device | Tile re-render |
| Custom | Declared FLOPs and bytes | Redundant run |

N is the model's parameter count.

**Why this answer and not GPU-hours.** A GPU-hour pays for claimed time. A Quadro K2200 hour and an RTX 5090 hour are not the same thing, and a provider can always claim more time. NCU pays for output. A slow card takes longer for the same NCU and earns the same per job, so it cannot earn more by working "longer."

**Why language models are split into two phases.** Reading the prompt is compute-bound: one parallel pass. Generating is memory-bound: every token reads every weight. Pricing both by FLOPs would undercharge generation by about 10× on a single stream.

`batch` is set by McCluster's scheduler and recorded on the lease, never by the provider. Serving 16 requests together reads the weights once for all 16, so each request carries 1/16 of that traffic.

## 2. Devices: measured speed and physical ceilings

A device's speed `S` (NCU per second) is measured, never declared. McCluster sends benchmark jobs with fresh inputs:

```
S[key] = verified NCU ÷ server-observed wall time, over that key's runs     key = workload class | precision | batch bucket
```

**Speed is a profile, not one number (v1.1).** A card that is fast on compute-bound work can be slow on memory-bound work, and precision and batch change both. So `speedProfile` stores a separate S for each benchmark key. Batch buckets are 1, 2–7, 8–31 and 32+.

A job is judged against the speed for its own key. A key that has never been benchmarked has no speed, so that job is fully audited. The single figure the Earn tab shows is an estimate from the spec sheet, labelled simulated.

Its ceiling comes from its spec sheet. A device can beat the reference by at most its FLOP ratio on compute-bound work and its bandwidth ratio on memory-bound work:

```
S_max(compute) = TFLOPs_device / F_ref        S_max(memory) = GB/s_device / B_ref
```

A result faster than 1.25 × the ceiling, or 1.5 × the device's own benchmark, is flagged as physically implausible. That is how a spoofed GPU model or a faked timing shows itself.

The hardware table (`HARDWARE`) holds generous public peaks. It decides only what is impossible, never what anyone earns. An unknown device has no ceiling and stays in probation.

Before its first benchmark, a known card is estimated at 0.35 · min(compute ceiling, 2 × memory ceiling). That puts the reference card at 1.0. The estimate is shown in the calculator and never sets pay.

## 3. Price

Customers already buy credits: 1,000 MCC = $1 (`compute_credits_for_microusd`). The ledger counts integer micro-dollars (µ$).

```
C_p = NCU · r_p · μ              provider pay          r_p = 100 µ$/NCU  ($0.36 per reference-hour)
C_v = ρ · C_p                    verification          the expected cost of re-running audited jobs
C_n = GB moved · $0.01           network
C_s = GB-hours · $0.00005        storage
S   = C_p + C_v + C_n + C_s
P   = S · (1 + θ + m)            θ = 0.15 reserve, m = 0.50 margin
```

Every quote lists all six lines. They add up to the price to the micro-dollar, because the margin absorbs rounding.

**Two different things, not interchangeable:**

- **The cost multipliers** are what the formula applies. θ = 15% and m = 50% are percentages *of the cost subtotal S*. They are how the price is built.
- **The revenue allocation** is the result: each line's share *of the price P the customer pays*. With the defaults it comes to about **59% provider, 2–3% verification, 9% reserve and 30% McCluster**.

So "50% margin" means McCluster adds half of the cost on top, which is about 30% of the customer's dollar. "15% reserve" is about 9% of it. The 60/30/10 in the blueprint is a *target allocation*. The multipliers are set to land near it, and the receipt reports the allocation that actually happened.

**Surge** applies only to a busy workload class:

```
μ = 1 + 0.5 · max(0, U − 0.7) / 0.3
```

It is bounded between 1 and 1.5, and the provider's pay rises with it.

**Example.** An 8B model at 4-bit, 500 tokens in and 1,000 out, one stream:

- 5.77 NCU, memory-bound
- 0.98 MCC, about $0.00098
- Provider 577 µ$, verification 17, reserve 89, McCluster 297

## 4. What a contributor earns, net of electricity

```
gross/hour  = S · 3600 · r_p · utilization
energy/hour = watts · utilization / 1000 · $/kWh
net         = gross − energy           break-even $/kWh = gross / (kW drawn)
```

At $0.30/kWh (Connecticut-like), running full time on spec-sheet estimates:

| Card | S (NCU/s) | Net per 30 days | Break-even $/kWh |
| --- | --- | --- | --- |
| RTX 5090 | 1.78 | ≈ $336 | 1.11 |
| RTX 4090 | 1.00 | ≈ $162 | 0.80 |
| RTX 3060 12 GB | 0.22 | ≈ $19 | 0.46 |
| Quadro K2200 | 0.006 | **loses ≈ $13** | 0.03 |

The calculator states the loss rather than hide it. Most marketplaces show gross per hour. Showing net per device, at the owner's own electricity price, is one of the things this offers that others don't.

## 5. Why cheating loses money

| What a cheater tries | What stops it |
| --- | --- |
| Claim more time | Pay is per verified output, not time. |
| Claim a faster or different GPU | Speed is measured by the server. A speed above physics or above the device's own benchmark is flagged. |
| Return made-up or cheaper output | Audits re-run a share of jobs on a different owner's machine on a different network. Canaries are jobs with a known answer, indistinguishable from real work. |
| Run a smaller model and claim a bigger one | Likelihood audit (section 6). |
| Copy another job's answer | Each result is bound to its job: SHA-256(job id ‖ nonce ‖ output). |
| Many fake identities | New devices start in probation with every job checked. Payouts need a verified payout identity. Holdback starts at 50%. |

**Reputation** is the mean of a Beta posterior, with a failed audit weighing ten passes:

```
r = (2 + passes) / (4 + passes + 10·fails)
```

**Holdback** is the share of each payout that waits 7 days before it can be paid out. It is exactly what a cheater forfeits:

```
h = 0.10 + 0.40·(1 − r)
```

**Audit rate.** Every job is checked for the first 20 jobs, and for 50 jobs after any failure. Otherwise:

```
ρ = min( 1 ,  max( 0.03 + 0.22·(1 − r) ,  2 · e / (e + L) ) )
```

Here `e` is what one job pays and `L` is the held-back balance at stake. ρ is a probability, so it is capped at 1. When little is held back against a large job, the deterrence term passes 1 and every such job is audited. That is what the engine does (`auditRate`), and a test pins it.

The second term is the **deterrence floor**. Faking a job is worth `(1 − ρ)·e` if it escapes, and costs `ρ·L` if caught. That expected value is negative whenever `ρ > e/(e + L)`, and the factor 2 is a safety margin. The test suite checks across reputations, job sizes and balances that faking is never profitable at the engine's own rate.

**Compounding.** The chance of being caught at least once in n fakes is `1 − (1 − ρ)^n`. At 5% audits, 60 fakes are caught 95% of the time.

**On a failed audit:**
- The customer is refunded from the reserve.
- The provider's held-back balance moves to the reserve.
- Reputation drops and the provider goes back to full audits.
- Three strikes suspend the device.

## 6. How a result is checked

| Workload | Method | Pass |
| --- | --- | --- |
| Language model | **Likelihood audit + re-runs + canaries.** The auditor scores the returned tokens under the claimed model in one prompt pass, which is far cheaper than generating them. A low score sends the job to a full re-run. | Provisional: mean token log-likelihood within 0.15 nats of the auditor's own sample. Not yet calibrated. |
| Embeddings | Re-run | Cosine ≥ 0.999 |
| Diffusion | Re-run with the same seed | SSIM ≥ 0.97 |
| Speech to text | Re-run | WER ≤ 2% |
| Training | Re-run a random slice of steps from the last checkpoint | Loss within 1% |
| Rendering | Re-render a tile the provider could not predict | PSNR ≥ 40 dB |
| Custom | Re-run | Equal hashes |

The likelihood audit is what makes screening language models affordable: re-generating costs as much as the job, while scoring costs one prompt pass. **It is a screen, not proof of which model ran.** A substitute model can sometimes write statistically plausible text, so independent re-runs and canary jobs keep running alongside it.

The 0.15-nat threshold is provisional. It must be calibrated across model families, tokenizers, quantization levels and sampling settings before it decides anything on its own.

## 7. Settlement: double entry

Each settled job moves the customer's reserved credit into accounts that sum to exactly what was charged:

| Account | Gets |
| --- | --- |
| `customer` | −P |
| `provider:available` | C_p · (1 − h) |
| `provider:held` | C_p · h |
| `verification` | C_v |
| `network` | C_n + C_s |
| `reserve` | θ·S |
| `platform` | the margin |

`settle()` refuses to return an unbalanced entry set.

## 8. What it builds on (nothing parallel)

- **Devices:** `ops_compute_nodes`. Ed25519-enrolled, with inventory (GPU model, VRAM, driver) and `measured_inference`. Core: `core/src/compute/`.
- **Jobs:** `ops_compute_tasks` and `ops_compute_leases`. Claim, start, heartbeat, complete and fail all go through `compute_transition_lease_v2`, with attempt fencing and lease-token hashes. Server-observed lease timing is where `S` comes from.
- **Credits:** `compute_credits_for_microusd`, `compute_reserve_credits`, `compute_settle_request`, `api_credit_ledger`, and the Worker's `/v1/compute/*` (`workers/mccluster/src/compute-api.js`).
- **Payouts:** Stripe Connect onboarding (`action-connect.js`) and payout intents (`action_creator_payout_intents`).

## 9. What is still needed (needs owner approval to apply)

1. **Ledger tables**, as one pending migration (not written yet; this is its shape):
   - `compute_provider_accounts`: a contributor ↔ their nodes ↔ a payout identity.
   - `compute_work_receipts`: per completed lease, its NCU, the quote's lines, the audit outcome and the engine version.
   - `compute_ledger_entries`: double entry, one row per account line, with a check that each receipt sums to zero.
   - `compute_node_trust`: passes, fails, measured speed per class, holdback balance.
2. **Settlement on lease completion:** `compute_transition_lease_v2` `complete` writes the receipt and the entries in one transaction.
3. **Audits:** an audited lease enqueues a twin task, constrained to a different owner, and compares the two with the class's method.
4. **Benchmarks:** a benchmark capability that nodes run on enrollment and at random intervals.
5. **Opening to outside contributors:** nodes are owner-trusted and org-scoped today. A contributor model needs the accounts in item 1 and the pending device-enrollment SQL (PROMOTION-ORDER 26.1 and 26.2).

## 10. Estimates, measurements and money

Three kinds of numbers appear in ComputeOS. They are never mixed up.

| Kind | What it is | Where it appears |
| --- | --- | --- |
| **Estimate** | From a spec sheet, before any measurement: `estimatedSpeed`, and every figure in Control's Earn tab | Labelled "simulated"; never sets pay |
| **Measurement** | A device's verified benchmark speed and each job's verified NCU | Receipts, trust records, the plausibility check |
| **Money** | Ledger lines in µ$, only after settlement is approved | Nowhere yet: settlement is off and nothing is withdrawable |

## 11. Before this goes to production (owner, 2026-12-05)

Pricing defaults are provisional, production settlement is not approved and payouts stay disabled. Before settlement is approved:

1. **Estimates vs measurements:** documented above (section 10). The provider statement and receipts must say which they show.
2. **Economic versioning (mandatory).** Every receipt preserves the fields below, so a later change never rewrites what a contributor earned or a customer was charged. The engine already stamps them: `VERSIONS` on every quote, and `receipt()`, which refuses a receipt without a quote ID, a settlement ID or a balanced settlement.

   | Field | Purpose |
   | --- | --- |
   | `engine_version` | The exact economics implementation |
   | `pricing_version` | Provider rate and pricing parameters |
   | `reference_device_version` | NCU calibration |
   | `benchmark_version` | How device performance is measured |
   | `audit_policy_version` | Verification and deterrence rules |
   | `quote_id` | The original customer quote |
   | `settlement_id` | The unique accounting transaction |
3. **Provider profitability threshold:** devices whose electricity-adjusted net falls below a minimum share of gross are not offered work by default. The owner of the device can see why.
4. **Failed, interrupted and disputed jobs:**
   - A failed job is not charged.
   - An interrupted job is charged only for verified checkpointed work.
   - A disputed result is held, not paid, until a McCluster node referees it.
5. **No double settlement:** one receipt per lease attempt, enforced by a unique key, alongside the existing attempt fencing. Settlement is idempotent.
6. **Provider earnings statement:** gross, deductions (electricity is the owner's estimate; verification and fees are McCluster's), held back, and available.
7. **Simulated vs withdrawable:** simulated figures and real balances are shown in different places and labelled differently. Nothing is withdrawable while payouts are disabled.
8. **No silent subsidy:** McCluster never covers a job whose actual cost (infrastructure plus verification, for example a probation device checked at 100%) exceeds its price unless that subsidy is explicitly approved. Every receipt reports its realized margin.

## 12. Open decisions for the owner

- **Provider rate.** `r_p` = 100 µ$/NCU ($0.36 per reference-hour). Market rents for a 4090 class card run roughly $0.30–0.70/hour, so this pays at the low-to-middle of that range and prices the customer at about $0.62.
- **Margin and reserve.** m = 50% and θ = 15% of cost give about 30% and 9% of the customer's dollar.
- **Holdback length.** 7 days.
- **Payout identity.** Stripe Connect is the existing rail. Payouts stay off until the contributor model and its legal review exist.
- **Calibration.** The diffusion and speech constants should be re-measured on the actual reference machine before launch. The engine keeps them in one object for that reason.
