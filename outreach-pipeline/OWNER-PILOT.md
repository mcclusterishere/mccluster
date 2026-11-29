# Outreach Control: local staging handoff

Source inputs were exported from McCluster's private repository, not cloned or shared externally. Pipeline base: `cca075675d875648eaf797b3dd19e1398d696613` (mentor outreach #850). The additions are local only, not a draft PR or a deployment.

## Review on Prime

From this package directory, run `node bin/owner-pilot.mjs`, then open the printed loopback URL in a browser on Prime. The one-run key is local and regenerates on restart. Check status, choose Shiloh or OVH as the simulated worker, configure fallback and the draft cap, test a busy/offline Shiloh, and approve the exact visible synthetic draft. Mock delivery shows message and thread IDs. Simulate a reply to prevent further contact. Local fixture state survives a restart. Use `node --test test/owner-pilot.test.mjs` to verify the full API sequence. Nothing uses Gmail, Supabase, OVH or the actual Mac. The mock ledger and local access key are not production auth or delivery evidence.

## Reuse, not a second mail stack

- #850 already has verified source capture, Core research job, scheduled seed design, review rules and a pending service-only SQL package. Its procurement/wealth categories are mentor-specific; give HQ its own narrowly scoped campaign policy and official organization-source allowlist. Do not inherit its caps or sender.
- #854 already has candidate review, conservative eligibility and opt-out behavior. Its records-research campaign and sender content do not transfer to partner recruiting. Keep any outbound permissions campaign-specific.
- The repo already has an outbound CRM (`out_contacts`, `out_campaigns`, `out_recipients`, `out_events`) and Gmail connector paths, a historical first-touch Gmail transport, and self-host mail scripts. No migration or DNS changes needed for this pilot. For organized Gmail outreach, persist actual provider message/thread IDs and the sent event in canonical CRM, then apply the CRM Linked label. Handle unknown provider outcomes by reconciliation, not blind retry.
- #857's fellowship desk is a possible reusable onboarding door. Partner seat assignment belongs to the #879 → #888 → #889 HQ stack. Keep participant roles and org identity distinct.
- #883/#884 are the starting point for measured jobs in Control. Represent campaign jobs with the same leased/queued/running/completed timing and distinguish unavailable worker, waiting for capacity and explicitly permitted fallback.

## Native vertical slice sequence

1. Add owner-only Outreach inside the existing Control navigation and Worker auth. Start read-only for job status and draft/provenance. Controls should call server operations, not edit tables: sources/pause/caps, sender campaign, model/node and fallback, review/reject, reconciliation, cancel/suppress, and retry only where safe. Add owner/other-tenant/anonymous tests and audit setting changes.
2. Use pending migrations only after reconciling #850 with the canonical outbound CRM and #887 backend decisions. Supabase is durable truth. Approval is owner-attributed and names the exact sender, recipient, content, revision and scope; a changed draft invalidates it. Approval/enqueue/idempotency and leasing belong in a transaction. Unrelated legal, academic, personal and transactional mail is excluded from this campaign pilot.
3. OVH leases research/drafting. Verified evidence is gathered before dispatch. Shiloh receives only the minimal structured evidence for writing, with no mailbox credentials and no external-send capability. Treat source content as data. Validate structured output, exact source IDs, factual assertions, sender, tone and policy on OVH before writing the owner review queue. If not enrolled, busy or offline, wait by default. Only route to the explicitly chosen fallback. Avoid GPU overlap with production renders.
4. In staging, use a synthetic provider with delivery IDs and authenticated synthetic inbound events. Recheck suppression immediately before release. Mark received replies/opt-outs as hard stops and record reason. Test duplicate delivery, duplicate replies, stale edits, denied roles, regional/provider wait, worker outage, crash/unknown send outcome, and restore. Only later connect scoped provider credentials with owner approval. No bulk release or autonomous follow-ups by default.

## Owner coverage audit

The generated `staging/inventory-2026-11-29.json` (kept on Prime, deliberately not committed: it carries a dated schema catalog) is a source baseline, not a live readiness score. It fingerprints the exact local upstream ref and the dated database snapshot. It covers static HTML candidates, all declared Control views, Core capabilities, Worker route modules, relations, functions and policies. Re-run the tool against a fresh upstream and separately capture a current sanitized catalog before rollout. Do not equate one relation with one UI: job queues, logs and joins usually need an operational view, not CRUD; credentials and restricted records must stay inaccessible.

| Capability | Existing surface and data | Missing meaningful control or proof |
| --- | --- | --- |
| Outreach and campaign mailbox | Control People inbox, existing Gmail and CRM; #850 draft queue and receipt tables | Native owner review and pause/suppression, exact approved release, authenticated reply intake, reconciliation and worker routing. Local fixture verified; no provider integration. |
| Super-user, fellow and partner onboarding | #857 fellowship onboarding, HQ station/partner stack, existing organization/cohort membership | Invitation eligibility, role/cohort assignment, revoke and first-session audit from one owner workflow. Live tenant/isolation receipt and approved schema rollout absent. |
| Jobs and devices | Core leases, signed check-in, existing owner Control, #883/#884 | Live measured queue and runtime, captured worker/model and reason, safe cancel/retry and fallback; no live outbound dispatch proof. |
| Commerce/identity & permissions | Control Sell, account/auth, billing, roles, existing tenant entities | Map owner operations and authorized roles; distinguish approval from charge. Prove denied cross-tenant access and rollback. |
| Creator/music/media | Control Create, Creator Studio, music and publication, recorded consent and retention | Trace publish/revoke/access to existing commands and owner visibility. Keep recordings restricted. |
| Learning/missions/world and analytics | Existing participant screens, Control guidance, mission and analytics APIs and registry | Map feature toggles, evidence, policies, and views to real routes; confirm what can be configured and document what should be read-only. |

For every remaining capability add a row keyed by stable ID: frontend route → Worker's method and server guard → Core operation if any → Supabase RPC/table and RLS → exact Control operation/owner permission → positive and denial proof at a named commit. Mark as live-proven, staged, source-only, no owner action needed, or missing. Build missing operations in slices, starting with the three lanes above. The broad backend redesign is not complete.
