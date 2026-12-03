# Control Room Workload: durable job timing

Review at `control.html#system:workload`. This is a read-only extension of the existing Control Room, not a scheduler, remote shell, new permission, or alternate job store.

| Source | Scope in this slice |
| --- | --- |
| Core durable operations, `ops_agent_jobs` | Existing authenticated, selected-workspace read; 200 newest records and at most 150 displayed after filtering. |
| Device compute and AI | Lease/receipt data are separate from durable operations. #821 has AI-scoped Run History; #823/#834 are device job and attestation work. Neither is silently added to this dataset. |
| Creator Suite renders/retakes | #882 has distinct staging receipts and pending production gates. Not connected here. |
| HQ Blender and GIS/Globe | Direct, local, or build artifact evidence is not a durable Core job receipt. Not connected here. |
| Media and publishing | Existing specialist Control views, not combined into this snapshot. |

Created, started, finished and last updated are different fields. Show queue wait only with real creation and start timestamps. Show queued-so-far for a never-attempted queued job; the age of a retried job is not the time spent on its current queue attempt. Active elapsed time requires a reported start. Final runtime requires recorded start and finish; total time is creation to reported finish. Use the refresh timestamp only for ongoing durations and age. No ETA is calculated.

The replayable Core job schema records creation, update and a renewable lease heartbeat. The current runner updates `locked_at` during heartbeats and clears it on completion. It does not persist canonical `started_at` and `finished_at` in that table, so many real rows will correctly show **Not recorded**. Do not treat the lease identifier as worker identity, the heartbeat as start time, or any update as finish time. No raw payload, trace, or log access is added. An updated snapshot can be requested using **Refresh jobs**.

A later control-plane slice should attach authorized canonical lifecycle receipts, with attempt IDs and true start/finish events, to the existing owner-scoped reads. Check same-tenant access, stale-reader recovery, and retry semantics before adding more sources. Add progress or results only when the corresponding source records and authorizes them. Estimate time to finish only after validating comparable measured jobs, and label the basis.

Verification for this slice: whole-page Control Room fixture tests for recorded and missing timings, retry and malformed timestamp behavior, status filters, inspector, refresh, account lifecycle, and signed-out denial. This does not attest production permissions or live telemetry.

Next backend acceptance: record the first start and terminal transition once per job, and the start/end outcome once per attempt, using the same durable, tenant-scoped transition that changes its status. Keep lease heartbeats independent. Test finished, failed, blocked, canceled, leased, retried, and lease-expired work against the same job and attempt IDs. For Creative/media, device compute, Creator Suite production and GIS, each adapter must prove its authoritative receipt, workspace scope, source freshness, and optional progress/result availability before appearing in Workload. No duplicate scheduling or local artifact ingestion is part of this PR.
