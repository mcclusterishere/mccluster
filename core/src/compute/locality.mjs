// Device roles and private locality for the McCluster compute network.
//
// Every worker (Mac, Windows PC, Linux server) reports, inside its signed heartbeat:
//   - its role: `worker` (takes whole jobs from anywhere, like OVH or Prime) or `cluster_host`
//     (offers to lead a local cluster with the devices next to it), and
//   - which other devices are physically near it, as workspace-keyed one-way IDs only:
//       lan_…  one per local network (default gateway hardware address + gateway address)
//       tb_…   one per Thunderbolt cable (both ends' interface addresses, order-independent,
//              so the two Macs on one cable compute the same ID).
// Core never receives an IP or MAC address. Core treats an ID as locality evidence only when two or
// more enrolled device keys independently report it. This module has no dependencies so the node
// runtime bundle can copy it.
import { createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const LOCALITY_SCHEMA = 'mccluster-locality/1';
export const CLUSTER_SCHEMA = 'mccluster-cluster-role/1';
export const ROLES = Object.freeze(['worker', 'cluster_host']);
const LAN_ID = /^lan_[0-9a-f]{32}$/;
const HOST_ID = /^host_[0-9a-f]{32}$/;
const LINK_ID = /^tb_[0-9a-f]{32}$/;
const MAX_LINKS = 8;
const LIVE_MS = 180_000;

// ---------------------------------------------------------------- identifiers

export function normalizeMac(value) {
  const parts = String(value || '').trim().toLowerCase().split(/[:-]/);
  if (parts.length !== 6 || !parts.every(part => /^[0-9a-f]{1,2}$/.test(part))) return null;
  const mac = parts.map(part => part.padStart(2, '0')).join(':');
  // Broadcast, all-zero and multicast addresses are never a neighbor.
  if (mac === 'ff:ff:ff:ff:ff:ff' || mac === '00:00:00:00:00:00' || (parseInt(parts[0], 16) & 1) === 1) return null;
  return mac;
}

function keyed(orgId, kind, material) {
  if (!orgId) throw new Error('A workspace is required to derive private locality IDs.');
  return `${kind}_${createHmac('sha256', `${LOCALITY_SCHEMA}:${orgId}`).update(material).digest('hex').slice(0, 32)}`;
}
export const lanId = (orgId, gatewayMac, gatewayIp) => keyed(orgId, 'lan', `lan|${gatewayMac}|${gatewayIp}`);
export const linkId = (orgId, macA, macB) => keyed(orgId, 'tb', `tb|${[macA, macB].sort().join('|')}`);
/** One per physical machine, so two workers on the same computer are never "near" each other. */
export const hostId = (orgId, machineId) => keyed(orgId, 'host', `host|${machineId}`);

/** The machine's stable hardware or OS identifier: macOS IOPlatformUUID, Linux machine-id, Windows MachineGuid. */
export function machineIdentifier({ platform = process.platform, run = execFileSync, readFile = fs.readFileSync } = {}) {
  if (platform === 'darwin') return tryRun(run, '/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])?.match(/"IOPlatformUUID"\s*=\s*"([0-9A-F-]{36})"/i)?.[1] || null;
  if (platform === 'win32') return tryRun(run, 'reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'])?.match(/MachineGuid\s+REG_SZ\s+([0-9a-f-]{36})/i)?.[1] || null;
  for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try { const value = String(readFile(file, 'utf8')).trim(); if (/^[0-9a-f]{32}$/i.test(value)) return value; } catch { /* next */ }
  }
  return null;
}

// ---------------------------------------------------------------- command output parsers

/** macOS `route -n get default` and Linux `ip route show default`. */
export function parseDefaultRoute(text) {
  const mac = String(text || '');
  const darwin = { gateway: mac.match(/^\s*gateway:\s*(\S+)/m)?.[1], iface: mac.match(/^\s*interface:\s*(\S+)/m)?.[1] };
  if (darwin.gateway && darwin.iface) return darwin;
  const linux = mac.match(/^default via (\S+) dev (\S+)/m);
  if (linux) return { gateway: linux[1], iface: linux[2] };
  // Windows `route print -4 0.0.0.0`: "0.0.0.0  0.0.0.0  <gateway>  <interface ip>  <metric>"
  const windows = mac.match(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)/m);
  if (windows) return { gateway: windows[1], iface: windows[2] };
  return null;
}

/** ARP/neighbor tables: macOS/BSD `arp -an`, Linux `ip neigh`, Windows `arp -a`. */
export function parseNeighbors(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    let match = line.match(/\((\d+\.\d+\.\d+\.\d+)\) at ([0-9a-f:]+) on (\S+)/i);
    if (match) { const mac = normalizeMac(match[2]); if (mac) out.push({ ip: match[1], mac, iface: match[3] }); continue; }
    match = line.match(/^(\d+\.\d+\.\d+\.\d+) dev (\S+) lladdr ([0-9a-f:]+)/i);
    if (match) { const mac = normalizeMac(match[3]); if (mac) out.push({ ip: match[1], mac, iface: match[2] }); continue; }
    match = line.match(/^\s*(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{2}(?:-[0-9a-f]{2}){5})\s+dynamic/i);
    if (match) { const mac = normalizeMac(match[2]); if (mac) out.push({ ip: match[1], mac, iface: null }); }
  }
  return out;
}

/** macOS `networksetup -listallhardwareports`: Thunderbolt network ports with their own addresses. */
export function parseThunderboltPorts(text) {
  const ports = [];
  for (const block of String(text || '').split(/\n\s*\n/)) {
    const name = block.match(/Hardware Port:\s*(.+)/)?.[1]?.trim();
    const device = block.match(/Device:\s*(\S+)/)?.[1];
    const mac = normalizeMac(block.match(/Ethernet Address:\s*(\S+)/)?.[1]);
    if (name && device && mac && /thunderbolt/i.test(name) && !/bridge/i.test(name)) ports.push({ device, mac });
  }
  return ports;
}

// ---------------------------------------------------------------- probe (runs on the device)

function tryRun(run, file, args) {
  try { return run(file, args, { encoding: 'utf8', timeout: 3000, maxBuffer: 512 * 1024, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); }
  catch { return null; }
}

/** Observe this device's locality. Returns only workspace-keyed IDs; addresses never leave this function. */
export function probeLocality({ orgId, platform = process.platform, run = execFileSync, now = () => new Date(), readFile = fs.readFileSync } = {}) {
  const machine = machineIdentifier({ platform, run, readFile });
  const result = { schema: LOCALITY_SCHEMA, observed_at: now().toISOString(), host_id: machine ? hostId(orgId, machine) : null,
    lan: null, thunderbolt: [], evidence: 'self_reported', unsupported: [] };
  const routeText = platform === 'darwin' ? tryRun(run, '/sbin/route', ['-n', 'get', 'default'])
    : platform === 'win32' ? tryRun(run, 'route', ['print', '-4', '0.0.0.0'])
    : tryRun(run, 'ip', ['route', 'show', 'default']);
  const neighborText = platform === 'darwin' ? tryRun(run, '/usr/sbin/arp', ['-an'])
    : platform === 'win32' ? tryRun(run, 'arp', ['-a'])
    : tryRun(run, 'ip', ['neigh', 'show']);
  const neighbors = parseNeighbors(neighborText);
  const route = parseDefaultRoute(routeText);
  const gateway = route && neighbors.find(entry => entry.ip === route.gateway);
  if (gateway) result.lan = { network_id: lanId(orgId, gateway.mac, gateway.ip) };

  if (platform === 'darwin') {
    const ports = parseThunderboltPorts(tryRun(run, '/usr/sbin/networksetup', ['-listallhardwareports']));
    const links = new Set();
    for (const port of ports) {
      for (const peer of neighbors.filter(entry => entry.iface === port.device && entry.ip.startsWith('169.254.'))) {
        links.add(linkId(orgId, port.mac, peer.mac));
      }
    }
    result.thunderbolt = [...links].slice(0, MAX_LINKS).map(link_id => ({ link_id }));
  } else {
    result.unsupported.push('thunderbolt_link_probe');
  }
  return result;
}

// ---------------------------------------------------------------- role (local, set by the owner's app)

export function normalizeCluster(input) {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const role = ROLES.includes(value.role) ? value.role : 'worker';
  const name = typeof value.cluster_name === 'string' ? value.cluster_name.trim().slice(0, 80).replace(/[\x00-\x1f\x7f]/g, '') : '';
  return { schema: CLUSTER_SCHEMA, role, cluster_name: role === 'cluster_host' ? (name || null) : null };
}

export function readClusterRole(stateDir) {
  try {
    const file = path.join(stateDir, 'cluster.json');
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 4096) return normalizeCluster({});
    return normalizeCluster(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch { return normalizeCluster({}); }
}

// ---------------------------------------------------------------- Core side

/** Server-side validation of a heartbeat's locality block. Anything malformed is dropped, not stored. */
export function normalizeLocality(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.schema !== LOCALITY_SCHEMA) return null;
  const lan = LAN_ID.test(input.lan?.network_id || '') ? { network_id: input.lan.network_id } : null;
  const thunderbolt = (Array.isArray(input.thunderbolt) ? input.thunderbolt : [])
    .map(entry => entry?.link_id).filter(id => LINK_ID.test(id || '')).slice(0, MAX_LINKS).map(link_id => ({ link_id }));
  const observed = Date.parse(input.observed_at);
  return { schema: LOCALITY_SCHEMA, observed_at: Number.isFinite(observed) ? new Date(observed).toISOString() : null,
    host_id: HOST_ID.test(input.host_id || '') ? input.host_id : null, lan, thunderbolt, evidence: 'self_reported',
    unsupported: (Array.isArray(input.unsupported) ? input.unsupported : []).filter(item => typeof item === 'string').slice(0, 4).map(item => item.slice(0, 40)) };
}

const live = (node, now) => node?.state === 'online' && !node.revoked_at && Number.isFinite(Date.parse(node.last_seen_at)) && now - Date.parse(node.last_seen_at) < LIVE_MS;
const localityOf = node => node?.inventory?.runtime?.locality || null;
export const roleOf = node => normalizeCluster(node?.inventory?.runtime?.cluster);

/**
 * Groups live devices that independently report the same private ID from different machines.
 * A device without a host ID counts as its own machine. Groups with fewer than two machines are dropped.
 */
export function localityGroups(nodes, now = Date.now()) {
  const lan = new Map(), thunderbolt = new Map(), hosts = new Map();
  for (const node of nodes || []) {
    if (!live(node, now)) continue;
    const locality = normalizeLocality(localityOf(node));
    if (!locality) continue;
    hosts.set(node.id, locality.host_id || `node:${node.id}`);
    if (locality.lan) lan.set(locality.lan.network_id, [...(lan.get(locality.lan.network_id) || []), node.id]);
    for (const { link_id: id } of locality.thunderbolt) thunderbolt.set(id, [...(thunderbolt.get(id) || []), node.id]);
  }
  const keep = map => new Map([...map].map(([id, ids]) => [id, [...new Set(ids)].sort()])
    .filter(([, ids]) => new Set(ids.map(nodeId => hosts.get(nodeId))).size >= 2));
  return { lan: keep(lan), thunderbolt: keep(thunderbolt), hosts };
}

/** The devices corroborated as near `nodeId` on other machines, Thunderbolt first. */
export function nearbyDevices(nodeId, groups) {
  const own = groups.hosts?.get(nodeId);
  const peers = (map, link) => [...map.values()].filter(ids => ids.includes(nodeId))
    .flatMap(ids => ids.filter(id => id !== nodeId && (!own || groups.hosts.get(id) !== own)).map(id => ({ node_id: id, link })));
  const thunderbolt = peers(groups.thunderbolt, 'thunderbolt');
  const seen = new Set(thunderbolt.map(entry => entry.node_id));
  return [...thunderbolt, ...peers(groups.lan, 'lan').filter(entry => !seen.has(entry.node_id))];
}

export const CLUSTER_INFERENCE_STATUS = Object.freeze({
  enabled: false,
  reason: 'Sharded inference across a cluster stays off until a shared-model run is verified on real devices (pair benchmark receipt with exact model revision, both devices\' runtime IDs and cleanup). Each member still takes whole jobs as a worker.',
});

/** Candidate clusters: every live cluster host with the live devices corroborated as near it. */
export function clusterCandidates(nodes, now = Date.now(), groups = localityGroups(nodes, now)) {
  const byId = new Map((nodes || []).map(node => [node.id, node]));
  return (nodes || []).filter(node => live(node, now) && roleOf(node).role === 'cluster_host').map(host => {
    const members = nearbyDevices(host.id, groups).map(peer => {
      const node = byId.get(peer.node_id);
      return { node_id: peer.node_id, display_name: node?.display_name || null, link: peer.link, role: roleOf(node).role,
        memory_bytes: node?.inventory?.memory_bytes ?? null, platform: node?.inventory?.platform || null };
    });
    return { host_node_id: host.id, name: roleOf(host).cluster_name || `${host.display_name}'s cluster`, host_display_name: host.display_name,
      members, size: members.length + 1, link: members.some(member => member.link === 'thunderbolt') ? 'thunderbolt' : members.length ? 'lan' : null,
      combined_memory_bytes: [host, ...members.map(member => byId.get(member.node_id))].reduce((sum, node) => sum + (Number(node?.inventory?.memory_bytes) || 0), 0),
      inference: CLUSTER_INFERENCE_STATUS };
  });
}
