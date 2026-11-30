# Private owner fleet evidence snapshot

`core.compute.devices.evidence` adds one read-only action to the existing owner MCP.
No independent network service, tunnel, or schema migration. Dedicated staging only; the
same flag `MCCLUSTER_FLEET_EVIDENCE=staging` must be explicitly set on the private Worker,
Core and each authorized collector. The Worker must verify the signed-in house owner and stamp
the house organization, and Core independently checks membership. Edge HMAC is required. Do
not turn this on for public/production.

- Git comes only from an owned worker's authenticated, nonce-checked heartbeat. Set one approved
  `MCCLUSTER_FLEET_EVIDENCE_REPO_DIR` per worker when staging the worker config, then reuse that
  worker's existing identity. The reporter does not fetch, reserve a job, inspect dirty files, read
  diffs, or accept remote arguments. It measures `HEAD` and cached `refs/remotes/origin/main` for
  the allowlisted McCluster repo. That Git result is a signed worker report, not independent
  attestation of the checkout or upstream latest main.
- Heartbeats stale after three minutes. Git has its own five-minute collection deadline; neither
  stale nor future evidence may masquerade as fresh. Older receipts remain historical proof, not
  confirmation the worker is online. Stale and missing Git, unavailable receipt feed, and a real
  empty receipt feed are separate. Ambiguous duplicated node/task/lease records are suppressed.
- Only completed persisted leases joined to matching completed tasks, owned node and organization
  are projected. The receipt IDs and timestamp prove what Core persisted, not the model, artifact,
  Git revision used by the job, or independently verified runtime hardware. No raw payload,
  transcript, paths, tokens, host/IP identities, Git diff, or remote URLs are returned.
- This version projects up to 24 distinct owned nodes and eight recent receipts per node. An
  offline physical inventory is not an authenticated worker report. Signed-in private staging
  identity, updated reviewed Worker/Core and all enrolled staged reporter connections still need
  a real staging verification before anyone should depend on this feed.

Offline checks: `node --test scripts/test/fleet-evidence.test.mjs` covers a real local divergent
Git checkout, redaction, callback-free enrollment stripping, aging, cross-tenant isolation,
duplicate receipt rejection, and the actual existing Worker request handler using synthetic
upstreams. No live coordinator, worker update or Supabase calls are involved.
