# Owner device loadout projection (v1)

Extends the existing owner MCP / Core contract with read-only `core.compute.devices.loadout`. Uses the same house-owner membership check and the existing enrolled device and owner-test tables. No migration, worker command, enrollment write, model pull, new job, or ingestion is needed. The Worker overwrites caller-provided org and actor on the existing owner transport. This patch is staged code, not a deployment.

`observed_at` is when the read happened. `telemetry.last_seen_at` is the Core node record's server-side last-seen value (which may also be initialized at enrollment). It is **not** proof the hardware was re-probed at that instant, nor status of a separate remote-control client. A recent non-future record is fresh for 180 seconds; stale and unknown are separate. Old telemetry and a successful historical job stay distinct from a live route.

Per workflow:

- `reported_installed: advertised` means the enrolled worker is reporting a reviewed implementation, not independently audited installation. `unknown` means we do not have that input, not that something is absent.
- `verified_execution` only returns an exact Qwen3 8B owner test with a matching completed lease, model, device, and timestamp. It never returns raw output or claims evidence for vision, pair, or media workflows. A failed verification read is explicit in `verification_feed`.
- `eligibility` uses the existing owner routing policy for exact reviewed text/vision models. It is not a reservation or evidence that two computers share memory. Pair control can be advertised, but cannot become eligible from this projection. Blender, Unreal and transcription stay unknown without a trusted source for those workflows.

Only explicit fields are projected. No hostnames, IPs, paths, arbitrary model identifiers, raw job output, environment, GPU UUID, enrollment details or internal error strings. A cross-organization input is rejected before any node or test read.

Local check: `node --test core/test/device-loadout.test.mjs core/test/owner-devices.test.mjs core/test/owner-routing.test.mjs`.
