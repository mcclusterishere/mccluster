# Equity Uprise HQ: tour, free lab, cohort pilots and owner operations

**Status: built and proven in local staging on a branch; not deployed, migration not applied.** Stacked on the HQ stations work ([HQ-STATION-WIRING.md](HQ-STATION-WIRING.md), PRs #879 and #888). This page is the contract; the status register stays in `HQ-STATION-WIRING.md`.

## The journey

1. **Tour** (`/hq/`, top of the existing scroll view). Two approved HQ Interior v2 renders: `F01_ENTRY` (arrival) and `F06_HALO_CLOSE` (the Halo). A three-step tour and two buttons:
   - **Can you diagnose this machine?** opens the free lab directly (`/hq/station.html?lab=diagnose-bench-07`, carrying `?src=`).
   - **Book a cohort pilot** jumps to the request form on the same page.

   The tour does not link to the 3D viewer, so `screens/building.html` keeps its owner-only gate.
2. **Free lab** (`/hq/station.html?lab=diagnose-bench-07`, the existing station route). Content: `production/hq-free-lab-v1.json`. It uses a fictional machine, maker and readings, marked on every screen.
   - **Floor 1:** meet the machine and the ticket. Checking in needs an M Account and a fictional-data acknowledgement.
   - **Floor 5:** seeded symptoms and six diagnostic checks. Each check reveals its result only after it is run. Then the diagnosis and the fix, each with feedback and retries.
   - **Floor 6:** a printable report built only from the learner's recorded steps.
   - **Resume:** the page rebuilds from the server on every load, on any device.
3. **Share** (optional, explicit). The learner creates a revocable link to a **redacted** copy: no name, account, session or timeline. The secret travels in the URL fragment (`#share=`) and is stored only as SHA-256. A revoked link answers 404.
4. **Pilot request.** Schools, workforce programs and repair shops send:
   - organization, type and contact;
   - seat count, within the owner's limits;
   - preferred start and scheduling notes;
   - optional equipment-loan interest and notes.

   The request is stored in `hq_pilot_requests`, and the contact is mirrored to `leads` (the CRM). Nobody is emailed.
5. **Owner:** inquiry → quoted → accepted → scheduled (or declined / cancelled).
   - **Quote.** The owner types the total, or it is seats × the configured price per seat. No default price exists. The quote link (`/hq/index.html#quote=<secret>`) is shown once, for the owner to send themselves.
   - **Accept.** The partner accepts from that link.
   - **Payment.** Online card payment is offered only when every gate is open (below).
   - **Schedule.** Scheduling creates the partner org (`orgs`, kind `business`) and its cohort (`action_cohorts`). The seat limit is the quoted seat count, and the owner can assign a facilitator.
6. **Pilot operations.**
   - **Seats.** The owner grants and revokes seats by account ID (`hq_pilot_grant_seat` / `hq_pilot_revoke_seat`; seats are `action_cohort_members`). The limit holds under concurrency, and only M Account holders get a seat.
   - **Learners.** An assigned learner runs the lab "for" their pilot.
   - **Facilitator.** Reviews the hash-chained evidence, grades it against the versioned rubric (`hq-diagnose-rubric` v1.0.0), and issues an **internal completion record**. It needs a latest grade ≥ 8/12 and is never a credential. The learner sees the feedback and the record on Floor 6.
   - **Revocation.** A revoked seat stops pilot work on the next call. Nothing recorded is deleted, and the free lab stays open.

## Where things live (no second store)

| Concern | Canonical store |
| --- | --- |
| Lab evidence | `learning_lab_sessions` + `learning_evidence_events` (hash-chained, append-only); pack `hq-free-lab`, scenario `HQ-DIAGNOSE-BENCH-07-V1` |
| Lab index, share links, grades, completions | new: `hq_lab_runs`, `hq_lab_report_shares`, `hq_lab_grades` (append-only), `hq_lab_completions` (revoke-only) |
| Pilot settings, requests, pilots | new: `hq_pilot_settings` (one row, null price), `hq_pilot_requests` (state machine trigger), `hq_pilot_cohorts` |
| Partner org, cohort, seats | `orgs`, `action_cohorts`, `action_cohort_members` |
| Contact | `leads` (house org) |
| Audit | `control_audit`, capability `hq.stations` |
| Funnel | `events` (first-party analytics); see below |
| Money | Stripe Checkout + the existing reconciler (`metadata.offering = hq-cohort-pilot`); the request keeps only the session id and its verified state |

Pending migration: `supabase/pending/20261129120000_hq_free_lab_pilot_v1.sql` (rollback alongside). It needs the HQ stations pending file first. RLS:
- a learner reads their own runs, shares, grades and completions;
- a facilitator reads only their own pilots (`hq_is_pilot_facilitator`);
- anon reads nothing;
- nothing is written from a client.

## Payment gates (exactly what blocks checkout)

`checkoutBlock()` in `workers/mccluster/src/hq/funnel.js` answers one reason, in this order:

1. `already_paid`
2. `quote_not_accepted`
3. `no_price_configured`
4. `checkout_disabled_by_owner`
5. `stripe_not_configured`
6. `stripe_key_unrecognized`
7. `live_charges_off`: a live key while the owner's live switch is off. The switch is off by default and was never turned on by this work.

The partner's quote shows the matching plain sentence.

Checkout uses the Worker's existing Stripe client (`whip/stripe.js`, `STRIPE_SECRET_KEY`), with an idempotency key per quote. Stripe returns to `/hq/index.html?checkout=done`; no quote secret is sent to Stripe. Payment is marked `paid` only after the Worker reads the session back from Stripe (`payment_status = paid`, matching `hq_pilot_request_id`), and `payment_livemode` records test versus live.

## Funnel

Five stages, written by the Worker to `events` with a deterministic UUID per fact (`on_conflict=id`, ignore duplicates):

| Stage | Counted once per |
| --- | --- |
| `hq_tour_view` | browser visit (a random id in sessionStorage); never under GPC or DNT |
| `hq_lab_start` | run (resuming is not a start) |
| `hq_lab_complete` | run |
| `hq_report_export` | run and kind (print, share) |
| `hq_pilot_inquiry` | request |

Props are only `{ funnel: "hq", source }`, with no `uid`, no evidence and no payment detail. The owner sees counts and conversion by source (`GET /v1/hq/admin/funnel`). These are distinct funnel facts, not people.

## Proof (local staging)

`scripts/staging/hq-funnel/serve.mjs`:
- applies the pending migrations on a throwaway PostgreSQL 16 (`scripts/test-hq-free-lab-db.sh`);
- serves the database through the repository's PostgREST subset;
- runs the real Worker handler and the real pages;
- adds an Auth double and a **local Stripe test stand-in** (or Stripe's real test mode with `HQ_REAL_STRIPE=1` and a test key).

The entry point is `http://127.0.0.1:4180/__staging/`. `scripts/e2e/hq-funnel.e2e.mjs` drives the three journeys at 390 px plus the access, isolation, dedup and audit checks, and writes `hq-funnel-e2e-results.json` and screenshots.

## Release blockers (owner decisions)

1. Land #879 (and #888), then this PR. Apply the two pending migrations in order to `zmnhbrjyhxzhkxmhkexs`, then deploy Worker `mccluster`.
2. **Stripe test mode against real Stripe.** Proven only against the local stand-in. It needs a Stripe test key in the Worker environment, or the account's test mode or sandbox attached to the connector. Then set a price and switch checkout on.
3. **Prices.** Set the price per seat and the seat limits in the owner controls. None is assumed.
4. **Fiction.** Review the lab content (`hq-free-lab-v1.json`), the rubric and the completion threshold, and confirm the fictional maker name.
5. **Live host captures.** `/hq/` and `/hq/station.html` already have live captures. No new page URL was added, so the platform-hosts crawl needs no new fixture.
6. **Stripe webhook.** Decide whether the reconciler should also mark the pilot paid from the webhook. Today the Worker verifies on the next quote view, and the reconciler records a TEST order.
