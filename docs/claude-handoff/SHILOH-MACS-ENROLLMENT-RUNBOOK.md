# Shiloh Macs (Mac mini and iMac): what the operator must run, and why it cannot run yet

Written on Prime, 2026-11-23. This session has no path to either Mac (no terminal, no SSH), so nothing below was executed on them. The steps are exact and come from PR #821 (`docs/control-plane/MACOS-NODE.md`, `core/macos/mccluster-node.mjs`) and PR #823 (`docs/control-plane/DEVICE-JOBS-CONTRACT.md`, `scripts/staging/device-jobs/README.md`).

## 1. There is no authorized staging endpoint reachable today

| Endpoint | Result (2026-11-23 ~02:30 UTC, from Prime) |
| --- | --- |
| `https://compute.mccluster.org/health` (Core compute gateway through its tunnel) | HTTP 530, origin unreachable |
| `https://core.mccluster.org/health` | HTTP 530 |
| `https://api.mccluster.org/v1/health` (Cloudflare Worker) | HTTP 200, `deployment_sha b51ede03` (the Worker is up, the Core behind it is not) |
| PR #821 temporary staging (`taking-dallas-webmaster-mistress.trycloudflare.com`) | expired 2026-11-22 23:03 UTC; NXDOMAIN |
| PR #823 staging (`scripts/staging/device-jobs/run.mjs`) | loopback-only on whichever machine runs it; it enrols a fixture node, never a remote device, by design |
| OVH VPS `vps-af4e71d9.vps.ovh.us` | `state rescued`, `netboot rescue`, last task `setNetboot` done 2026-11-22 19:23 EST (read-only check) |

Consequence: a Mac can enrol only against a running Core gateway reachable over HTTPS. None exists. Every enrolment step below becomes possible the moment the OVH Core is out of rescue and `compute.mccluster.org/health` answers `{"ok":true,"service":"mccluster-compute-gateway","protocol":"mccluster-compute/1"}`.

## 2. Owner steps before any Mac can enrol

1. Leave rescue: set netboot to `local` and reboot the VPS (owner action in the OVH console; not done by the agent).
2. Verify `https://compute.mccluster.org/health` as above and `https://core.mccluster.org/health`.
3. Choose the enrolment door for the Macs:
   - **Door A (available on today's Core, `main` at `b51ede03`)**: the shared enrolment token (`CORE_COMPUTE_ENROLL_TOKEN` on the Core). The owner reads it once from the Core host (`/etc/mccluster/core.env`), hands it to each Mac through the hidden prompt, and rotates it afterwards.
   - **Door B (PR #821, not promoted)**: Devices → Add this device → single-use `mcen1` credential. Needs `supabase/pending/compute_owner_enrollment_v1.sql` and `compute_owner_workspace_v1.sql` promoted, the Core and Worker from `codex/owner-ai-workspace-20261122` deployed, and `CORE_OWNER_AI_WORKSPACE_ENABLED=1`. Until then Door B does not exist on the server.
4. For job receipts with the PR #823 contract (`/v1/compute/jobs`, signed receipts): promote `supabase/pending/compute_job_attestations_v1.sql`, set `CORE_RECEIPT_SIGNING_KEY`, deploy the Core from `claude/adoring-goldberg-atdih1`. Without #823 on the Core, the job goes through the owner's Ask McCluster surface or the admin `POST /v1/compute/tasks` and the receipt is the task row plus lease, not a signed `mccluster-job-receipt/1`.

## 3. On each Mac, as the logged-in owner account (no sudo)

Prerequisites each Mac must already have: Apple Silicon macOS, Node 20+, Ollama bound to `127.0.0.1:11434`, and the starting model:

```bash
node --version
ollama --version && curl -s http://127.0.0.1:11434/api/version
ollama pull qwen3:8b
```

Give the two devices distinct names so their identities and receipts never collide, for example `shiloh-mac-mini` and `shiloh-imac`. Each Mac generates its own Ed25519 key during enrolment; nothing is copied between them.

### Door A (today's Core): the plain node agent from a reviewed checkout

```bash
git clone https://github.com/mcclusterishere/mccluster.git && cd mccluster && git checkout b51ede03
mkdir -p ~/Library/Application\ Support/McCluster\ Node
cp core/node-manifests/ovh-primary.json ~/Library/Application\ Support/McCluster\ Node/capabilities.json
```

Adjust the copied manifest so `labels.site` is this Mac's name and the executor stays `http://127.0.0.1:4790`. Start the adapter, then enrol once (the token is read from the environment for the one-shot and removed afterwards):

```bash
MCCLUSTER_OLLAMA_MODEL=qwen3:8b MCCLUSTER_OLLAMA_IMPLEMENTATIONS=qwen3.8b.local=qwen3:8b node core/src/compute/ollama-adapter.mjs &
read -s -p "one-time enrolment token: " MCCLUSTER_NODE_ENROLL_TOKEN; echo
MCCLUSTER_COMPUTE_URL=https://compute.mccluster.org \
MCCLUSTER_ORG_ID=<house org uuid> \
MCCLUSTER_NODE_NAME=shiloh-mac-mini \
MCCLUSTER_NODE_STATE_DIR="$HOME/Library/Application Support/McCluster Node" \
MCCLUSTER_NODE_MANIFEST="$HOME/Library/Application Support/McCluster Node/capabilities.json" \
MCCLUSTER_NODE_ENROLL_ONLY=1 MCCLUSTER_NODE_ENROLL_TOKEN="$MCCLUSTER_NODE_ENROLL_TOKEN" \
  node core/src/compute/node-agent.mjs
unset MCCLUSTER_NODE_ENROLL_TOKEN
```

Expected last line: `compute_node_enroll_only_done` with this Mac's `node_…` id. Then run the agent for real (same variables without the two `ENROLL` ones). Repeat on the iMac with `MCCLUSTER_NODE_NAME=shiloh-imac`.

### Door B (PR #821 installer, once promoted)

```bash
node core/macos/mccluster-node.mjs install --setup-file ./mccluster-device-setup.json --dry-run
node core/macos/mccluster-node.mjs install --setup-file ./mccluster-device-setup.json
```

The setup JSON comes from Devices → Add this device and holds no credential; the installer asks for the `mcen1` credential on the hidden terminal prompt, enrols, benchmarks `qwen3:8b` at 4K context, and registers the two LaunchAgents (`org.mccluster.node.adapter`, `org.mccluster.node.agent`). `node core/macos/mccluster-node.mjs status` afterwards.

## 4. One harmless job per Mac, and what the receipt must show

Both Macs advertise the same implementation `qwen3.8b.local`, so a job cannot be pinned to one of them by implementation alone. Three honest ways to get one receipt per device:

- **PR #821 owner surface**: route `{ mode: 'node', node_id: '<that Mac's node id>' }` from Ask McCluster → one run per Mac, receipt in the message metadata (`node.node_id`, `node.model`, `node.hardware_mode`, `generation_tokens_per_second`).
- **PR #823 admin door**: `POST /v1/compute/jobs` with `Idempotency-Key`, then `GET /v1/compute/jobs/:id/receipt`. Pause the other Mac in Devices (or stop its agent) while each job runs so the lease lands on the intended device; the receipt's `execution.node_id`, `node_display_name`, `platform`, `hardware_mode` and `output_sha256` are the proof, and `inference.mode` must read `single-device`.
- **Today's Core only**: `POST /v1/compute/tasks` with the admin token, then read `ops_compute_tasks.locked_by_node_id` and the lease row for the device, and the adapter's `{ model, usage, settings }` in `output`.

Harmless prompt suggestion: `Reply with exactly: HELLO FROM <device name>` with `num_predict 64`. Record per device: node id and key fingerprint, display name, `platform darwin`, `hardware_mode` (Metal evidence requires `size_vram > 0` in `/api/ps`), model name and digest, Ollama version, generation tokens per second, lease id, started/completed times.

## 5. Kept separate: EXO split inference

Not part of this proof. PR #821's `pair-adapter.mjs` is diagnostic-only (`inference_enabled:false`); PR #823 reports `inference.mode single-device` for every receipt a single lease can issue and reserves `shared-inference` for a receipt carrying completion attestations from two distinct enrolled nodes. A two-Mac generation needs the pinned EXO v1.0.71 installed on both Macs, the model revision pinned, and per-device evidence; none of that exists yet.

## 6. Verified read-only facts from the Macs

The owner reports that both Macs answered read-only terminal checks. Those checks were not visible to this session; their output (Node version, Ollama version, installed models, free memory) should be pasted into the evidence packet before enrolment so the first signed heartbeat can be compared against it.
