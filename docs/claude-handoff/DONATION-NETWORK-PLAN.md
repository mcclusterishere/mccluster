# Donation network: plan after the audit (2026-11-23)

Goal: a cross-platform, opt-in GPU donation network on McCluster Core where a device proves itself
because someone clicked "Donate this device" on it, from the site or the app. No operator runbook, no
token pasted from chat, no inbound port. Three full candidate plans from the audit are kept beside this
file's sources in the session scratchpad; this is the synthesis.

## What the audit found (read-only, file anchors in the workflow output)

- Sign-in works for anyone today. Every device surface is house-owner-only at three layers (browser,
  Worker `mccluster-mcp`, Core) and no per-user device ownership exists. "Donate this device" exists nowhere.
- Routing matches only capability, implementation, a feature subset, concurrency and (PR #821) a node pin.
  OS, architecture, GPU vendor, driver, backend, precision, model digest and free memory are detected and
  stored but never used to route or refuse. The backend label is guessed per vendor, not probed.
- Three silent paths exist: the Ollama adapter substitutes its default model unless `strict_model` is set
  (PR #821 only), a not-found retry on the default model, and Core's `localAiChat` CPU fallback in auto mode.
- Worker builds: Windows is the most complete (doctor plus the in-flight pause/limits/revoke and the desktop
  panel); macOS has two competing installers (#821 and #823, same launchd label); Linux has only the
  OVH-specific root unit, nothing for a donor and nothing Red Hat-family. CI is Ubuntu only.
- PR #821's pair code is scaffolding hard-wired to two Apple Silicon Macs on EXO MLX with inference disabled.
  There is no layer range, no placement owned by McCluster, no per-rank signature.
- A private prompt can reach an untrusted node today: no workload class on tasks, no claim-time check.
- Split-model runtimes: EXO is MLX only (macOS; Linux CPU; no Windows), so Apple+AMD cannot run on it.
  llama.cpp RPC (MIT) is the one runtime with Metal, Vulkan, CUDA, SYCL and CPU workers under one protocol,
  and upstream calls it proof-of-concept, with no authentication or TLS. Cake supports explicit layer ranges
  but its licence is non-commercial.
- Hardware this session reaches: AMD only (Prime). Apple is at Shiloh, Intel uninspected, NVIDIA none.
  Prime has no WSL, Docker or Podman.

## Design

1. **Capability schema `mccluster-capabilities/2`**, published by the worker and stored per node:
   os, os_version, arch, gpu vendor/model/driver, backend actually probed from the engine (metal, vulkan,
   cuda, rocm, sycl, cpu), runtime name and version, per model artifact: digest, quantization/precision,
   context, measured tokens/s, verified free memory with the model loaded, supported operations. Each fact
   carries how it was obtained (detected, engine-probed, benchmarked).
2. **Device states, earned in order:** `detected` (inventory seen) -> `enrolled` (single-use credential
   consumed, per-device key) -> `benchmarked` (signed benchmark on a named artifact) -> `supported` (the
   tuple os/arch/vendor/backend/runtime/artifact is on the allowlist AND a first routed job verified).
   Paused and revoked sit beside these. The site, the app and the owner view show the same four words.
3. **Eligibility at claim time with named refusals, never a substitution:** `OS_UNSUPPORTED`,
   `ARCH_UNSUPPORTED`, `BACKEND_MISMATCH`, `CPU_FALLBACK_REFUSED`, `MODEL_ARTIFACT_MISMATCH`,
   `PRECISION_MISMATCH`, `INSUFFICIENT_FREE_MEMORY`, `OPERATION_UNSUPPORTED`, `RUNTIME_VERSION_UNSUPPORTED`,
   `SCHEMA_VERSION_UNSUPPORTED`, `PRIVATE_WORKLOAD_UNTRUSTED_DEVICE`, `DEVICE_NOT_BENCHMARKED`. A job
   nobody can take says why, per candidate device. The three silent paths are removed.
4. **Self-serve donation.** Any signed-in account: Donate this device -> consent (versioned text) and
   limits (hours of day, load, memory, concurrency, idle/AC) -> the page issues a single-use ten-minute
   enrollment credential bound to that account and platform and hands it to the worker build (desktop app
   on Windows, signed pkg on macOS, a script plus systemd user unit on Linux, RHEL-family included). The
   worker enrolls outbound-only, benchmarks, takes one public known-answer job, and the device appears
   under "My devices" with Pause and Revoke. Sign-in stays available where no worker build exists; the page
   says "no worker for this platform yet" instead of hiding.
5. **Safety.** Community devices: allowlisted model implementations only, public workload class only, no
   browser or tool executors, no shell, no files, scoped per-device credential. Private prompts route only
   to devices the requesting account owns or has granted. Validated contribution (server-accepted, known
   answers sampled) is recorded apart from self-reported counters (the ledger already in flight).
6. **Owner view:** every device with state, capability tuple, last refusal reason, routing decisions per
   job. Contributor view: only their devices.
7. **Experimental split mode `mccluster-split/1`,** separate from the pool and off by default. McCluster
   picks one model build, assigns disjoint layer ranges per rank, starts and stops rank processes through
   the worker, and issues one group receipt binding job, artifact digest, runtime build, each device
   identity, each rank's layer range and each rank's own signature over its participation record. Runtime:
   llama.cpp RPC at one pinned build on every rank, private path only, owned devices only, public prompts
   only, because upstream says it is insecure. Apple+Apple first; then the first mixed pair that is really
   available. NVIDIA and Intel rows stay "unverified" until a device with that hardware produces a receipt.

## Stages (each ends in something testable)

- **A. Land what is in flight:** ledger fixes, doctor limits, desktop Contribute; commit, push.
- **B. Private staging on Prime, loopback only:** the #823 harness shape (real gateway, real agent, PGlite)
  with the real Ollama adapter instead of the fixture. Outcome: the first real Core-routed AMD job with a
  Core receipt, plus real refusals (wrong digest, wrong precision, CUDA asked of a Vulkan device, memory
  floor). Needs nothing from anyone.
- **C. Capabilities/2, states, eligibility and refusal codes, removal of silent paths,** with staging
  tests for failure and revocation (pause mid-queue, revoke mid-lease, reused credential, replayed receipt).
- **D. Contributor accounts and "Donate this device"** in Core tools, the Worker and the site (staging
  build), plus the Linux worker with a Red Hat-family container test in CI.
- **E. Split protocol with simulated ranks,** then a real pair when two devices exist on a private path.
- **F. Evidence matrix** filled only from receipts.

## What still needs the owner (and only this)

1. **A staging host others can reach.** Stage B runs on Prime's loopback, which proves AMD but lets nobody
   else donate. For a Mac at Shiloh to self-enroll from the site, the staging Core must sit behind the
   Access-protected hostname approved in the Dot handoff, or an equivalent you name. Without it, other
   people's devices cannot join staging, whatever the UI looks like.
2. **Opening device tools to non-owner accounts** is a new permission surface. Design assumes yes, scoped
   to "my devices"; say no and the flow stays owner-only.
3. **Split mode needs a downloaded llama.cpp build on each rank** and a private path between ranks. Both
   are installs/network changes on real machines; split work proceeds with simulated ranks until approved.
4. **Red Hat-family:** a CI container proves the installer and agent on that userland, not systemd, SELinux
   or a GPU. A real test needs a RHEL-family machine or approval to add WSL2/a VM on Prime.
5. **Code signing** (unchanged): without it the Windows and macOS worker builds are developer builds.
