# Device roles, locality and local clusters

Any Mac, Windows PC or Linux server that runs the McCluster worker and is signed in to an owner
workspace can take one of two roles:

| Role | What it does |
| --- | --- |
| **Worker** (default) | Takes whole jobs from anywhere over HTTPS, like OVH or Prime. |
| **Cluster host** | Offers to lead a local cluster with the devices next to it (same LAN or a Thunderbolt cable), so the cluster can later run a model none of them holds alone. |

The role is the owner's local choice. It is stored in `cluster.json` in the worker's private state
directory, set with `mccluster-node.mjs role --set worker|cluster_host [--cluster-name …]` or System →
Pair This Mac → This Mac's Role. The agent reports it in every signed heartbeat
(`inventory.runtime.cluster`). Core decides who belongs to a cluster; a device cannot add itself to
another device's cluster.

## Locality without addresses (`core/src/compute/locality.mjs`)

Each heartbeat carries `inventory.runtime.locality` (`mccluster-locality/1`), holding only
workspace-keyed one-way IDs (HMAC-SHA256 keyed by the workspace):

| ID | Derived from | Meaning |
| --- | --- | --- |
| `host_…` | macOS IOPlatformUUID, Linux machine-id, Windows MachineGuid | One per physical machine |
| `lan_…` | Default gateway's hardware address and IP | One per local network |
| `tb_…` | Both ends' Thunderbolt interface addresses, sorted | One per Thunderbolt cable; both Macs compute the same ID |

No IP address, MAC address or hardware UUID leaves the device. IDs from one workspace cannot be joined
with another's. Core validates the block (`normalizeLocality`) and drops anything malformed.

Locality is **corroborated, not asserted**. Core groups live devices only when two or more different
machines (distinct `host_…`) independently report the same `lan_…` or `tb_…`. Two workers on one
computer are never "near" each other. Devices with no fresh heartbeat (180 s) are excluded.
Thunderbolt detection is implemented for macOS. Windows and Linux report LAN locality and list
`thunderbolt_link_probe` as unsupported.

`core.compute.devices.list` now returns each device's `role`, `cluster_name` and `nearby` peers
(Thunderbolt first). It also returns `clusters`: every live cluster host with its corroborated
neighbors, combined memory and link type. Raw locality IDs stay inside Core.

## What is not enabled yet

`clusters[].inference.enabled` is `false`. Sharded inference across a cluster stays off until a
shared-model run is verified on real devices: the pair benchmark receipt with the exact model
revision, both devices' runtime IDs, and confirmed cleanup (`core/src/compute/pairs.mjs`,
`pair-adapter.mjs`). Until then every member keeps taking whole jobs as a worker.

Planned next, in order:

1. Turn a verified cluster into one schedulable capability, led by the host (generalizing the
   two-Mac pair to N members).
2. A direct, key-authenticated member-to-member handshake, so membership rests on peer-signed proof
   rather than matching self-reports.
3. Internet-wide task splitting across workers.
4. Community devices with trust tiers and a contribution ledger.
5. Model sharding across the internet, as an experiment for batch work only. Every generated token
   needs a network round trip between machines, so a model split over the internet runs at a few
   tokens per second.

Verified in isolated staging on one Mac (Hitman), Nov 29 2026:

- It reports its role and a `tb_…` link and shows as host of a size-1 cluster.
- Two simulated workers on the same machine are correctly not grouped with it.

A two-machine grouping needs a second enrolled machine, such as the iMac on the Thunderbolt cable.
