import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeMac, parseDefaultRoute, parseNeighbors, parseThunderboltPorts, probeLocality, lanId, linkId,
  normalizeLocality, normalizeCluster, readClusterRole, localityGroups, nearbyDevices, clusterCandidates, CLUSTER_INFERENCE_STATUS, machineIdentifier, hostId } from '../src/compute/locality.mjs';
import { validateInventory } from '../src/compute/protocol.mjs';
import { createDeviceService } from '../src/compute/devices.mjs';

// Every address below is invented for the test; none belongs to a real device.
const ORG = '00000000-0000-4000-8000-000000000001';
const TIME = Date.parse('2026-11-29T19:00:00Z');
const MAC_A = '36:a1:00:00:00:01', MAC_B = '36:b2:00:00:00:02';
const darwin = (ownTb, peerTb) => (file, args) => {
  if (file === '/sbin/route') return '   route to: default\ndestination: default\n    gateway: 192.168.50.1\n  interface: en1\n';
  if (file === '/usr/sbin/arp') return `? (169.254.10.20) at ${peerTb.replace(/^0/, '')} on en2 [ethernet]\n? (192.168.50.1) at c0:d7:a:0:0:1 on en1 ifscope [ethernet]\n? (192.168.50.255) at ff:ff:ff:ff:ff:ff on en1 ifscope [ethernet]\n? (169.254.9.9) at 1:0:5e:0:0:fb on en2 [ethernet]\n`;
  if (file === '/usr/sbin/ioreg') return `  "IOPlatformUUID" = "${ownTb === MAC_A ? '11111111-AAAA-4000-8000-000000000001' : '22222222-BBBB-4000-8000-000000000002'}"\n`;
  if (file === '/usr/sbin/networksetup') return `Hardware Port: Wi-Fi\nDevice: en1\nEthernet Address: 3c:00:00:00:00:aa\n\nHardware Port: Thunderbolt 1\nDevice: en2\nEthernet Address: ${ownTb}\n\nHardware Port: Thunderbolt Bridge\nDevice: bridge0\nEthernet Address: 36:00:00:00:00:ff\n`;
  throw new Error(`unexpected ${file} ${args}`);
};

test('addresses are normalized and broadcast or multicast entries are never neighbors', () => {
  assert.equal(normalizeMac('0:13:ef:b:c:69'), '00:13:ef:0b:0c:69');
  assert.equal(normalizeMac('A4-2B-00-00-00-09'), 'a4:2b:00:00:00:09');
  for (const bad of ['ff:ff:ff:ff:ff:ff', '00:00:00:00:00:00', '01:00:5e:00:00:fb', 'zz:00:00:00:00:00', '']) assert.equal(normalizeMac(bad), null);
});

test('route and neighbor parsers read macOS, Linux and Windows output', () => {
  assert.deepEqual(parseDefaultRoute('    gateway: 10.0.0.1\n  interface: en0\n'), { gateway: '10.0.0.1', iface: 'en0' });
  assert.deepEqual(parseDefaultRoute('default via 10.1.0.1 dev eth0 proto dhcp metric 100\n'), { gateway: '10.1.0.1', iface: 'eth0' });
  assert.deepEqual(parseDefaultRoute('Network Destination        Netmask          Gateway       Interface  Metric\n          0.0.0.0          0.0.0.0      192.168.1.1    192.168.1.20     25\n'), { gateway: '192.168.1.1', iface: '192.168.1.20' });
  assert.deepEqual(parseNeighbors('10.1.0.1 dev eth0 lladdr 52:54:00:12:34:56 REACHABLE\n10.1.0.9 dev eth0  FAILED\n'), [{ ip: '10.1.0.1', mac: '52:54:00:12:34:56', iface: 'eth0' }]);
  assert.deepEqual(parseNeighbors('  192.168.1.1           a4-2b-00-00-00-01     dynamic\n  192.168.1.255         ff-ff-ff-ff-ff-ff     static\n'), [{ ip: '192.168.1.1', mac: 'a4:2b:00:00:00:01', iface: null }]);
  assert.deepEqual(parseThunderboltPorts(darwin(MAC_A, MAC_B)('/usr/sbin/networksetup')), [{ device: 'en2', mac: MAC_A }]);
});

test('two Macs on one Thunderbolt cable derive the same private link ID, and no address leaves the probe', () => {
  const hitman = probeLocality({ orgId: ORG, platform: 'darwin', run: darwin(MAC_A, MAC_B), now: () => new Date(TIME) });
  const imac = probeLocality({ orgId: ORG, platform: 'darwin', run: darwin(MAC_B, MAC_A), now: () => new Date(TIME) });
  assert.equal(hitman.thunderbolt.length, 1, 'the multicast neighbor on en2 is ignored');
  assert.deepEqual(hitman.thunderbolt, imac.thunderbolt);
  assert.equal(hitman.thunderbolt[0].link_id, linkId(ORG, MAC_A, MAC_B));
  assert.equal(hitman.lan.network_id, imac.lan.network_id);
  assert.equal(hitman.lan.network_id, lanId(ORG, 'c0:d7:0a:00:00:01', '192.168.50.1'));
  const text = JSON.stringify(hitman);
  assert.match(hitman.host_id, /^host_[0-9a-f]{32}$/);
  assert.notEqual(hitman.host_id, imac.host_id);
  for (const secret of ['192.168', '169.254', MAC_A, MAC_B, 'c0:d7', '11111111-AAAA']) assert.ok(!text.includes(secret), `probe output must not contain ${secret}`);
  assert.notEqual(probeLocality({ orgId: '00000000-0000-4000-8000-000000000002', platform: 'darwin', run: darwin(MAC_A, MAC_B) }).thunderbolt[0].link_id,
    hitman.thunderbolt[0].link_id, 'IDs are keyed per workspace and cannot be joined across workspaces');
});

test('a device whose commands fail reports nothing rather than a guess; other platforms say what is unsupported', () => {
  const none = probeLocality({ orgId: ORG, platform: 'darwin', run: () => { throw new Error('denied'); } });
  assert.equal(none.lan, null); assert.deepEqual(none.thunderbolt, []);
  const linux = probeLocality({ orgId: ORG, platform: 'linux', run: (file, args) => args[0] === 'route' ? 'default via 10.1.0.1 dev eth0\n' : '10.1.0.1 dev eth0 lladdr 52:54:00:12:34:56 REACHABLE\n' });
  assert.match(linux.lan.network_id, /^lan_[0-9a-f]{32}$/);
  assert.deepEqual(linux.unsupported, ['thunderbolt_link_probe']);
  assert.throws(() => probeLocality({ orgId: '', platform: 'linux', run: () => 'default via 10.1.0.1 dev eth0\n10.1.0.1 dev eth0 lladdr 52:54:00:12:34:56\n' }), /workspace is required/);
});

test('Core stores only well-formed role and locality blocks', () => {
  const runtime = validateInventory({ runtime: { agent_version: 'x', cluster: { role: 'cluster_host', cluster_name: ' Studio\u0007 ' },
    locality: { schema: 'mccluster-locality/1', observed_at: '2026-11-29T19:00:00Z', lan: { network_id: 'lan_' + 'a'.repeat(32) },
      thunderbolt: [{ link_id: 'tb_' + 'b'.repeat(32) }, { link_id: '169.254.1.1' }, { link_id: 'tb_short' }], ip: '192.168.1.5' } } }).runtime;
  assert.deepEqual(runtime.cluster, { schema: 'mccluster-cluster-role/1', role: 'cluster_host', cluster_name: 'Studio' });
  assert.deepEqual(runtime.locality.thunderbolt, [{ link_id: 'tb_' + 'b'.repeat(32) }]);
  assert.equal(runtime.locality.ip, undefined);
  assert.equal(validateInventory({ runtime: { locality: { schema: 'other' } } }).runtime.locality, null);
  assert.equal(normalizeCluster({ role: 'root' }).role, 'worker');
  assert.equal(normalizeCluster({ role: 'worker', cluster_name: 'ignored' }).cluster_name, null);
  assert.equal(validateInventory({ runtime: { agent_version: 'x' } }).runtime.cluster, undefined, 'older agents are unchanged');
});

test('role file is read safely and defaults to worker', () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mccluster-role-'));
  try {
    assert.equal(readClusterRole(dir).role, 'worker');
    fs.writeFileSync(path.join(dir, 'cluster.json'), JSON.stringify({ role: 'cluster_host', cluster_name: 'Desk' }));
    assert.deepEqual(readClusterRole(dir), { schema: 'mccluster-cluster-role/1', role: 'cluster_host', cluster_name: 'Desk' });
    fs.writeFileSync(path.join(dir, 'cluster.json'), '{not json');
    assert.equal(readClusterRole(dir).role, 'worker');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const LAN = 'lan_' + '1'.repeat(32), OTHER_LAN = 'lan_' + '2'.repeat(32), TB = 'tb_' + '3'.repeat(32);
function node(id, { lan = LAN, tb = [], role = 'worker', name = null, seen = TIME, state = 'online', memory = 16 * 2 ** 30, platform = 'darwin', host = `host_${id.replace(/[^0-9a-f]/g, '').padEnd(32, '0').slice(0, 32)}` } = {}) {
  return { id, org_id: ORG, display_name: id.replace('node_', ''), state, revoked_at: null, last_seen_at: new Date(seen).toISOString(), capabilities: [], labels: {}, load: {}, max_leases: 1,
    inventory: { platform, arch: 'arm64', memory_bytes: memory, runtime: { cluster: { schema: 'mccluster-cluster-role/1', role, cluster_name: name },
      locality: { schema: 'mccluster-locality/1', host_id: host, lan: lan ? { network_id: lan } : null, thunderbolt: tb.map(link_id => ({ link_id })) } } } };
}

test('Core groups only corroborated, live devices and offers clusters around cluster hosts', () => {
  const nodes = [
    node('node_hitman', { tb: [TB], role: 'cluster_host', name: 'Studio' }),
    node('node_imac', { tb: [TB] }),
    node('node_pc', { platform: 'win32', memory: 32 * 2 ** 30 }),
    node('node_remote', { lan: OTHER_LAN }),
    node('node_stale', { seen: TIME - 10 * 60_000 }),
    node('node_lonely_host', { lan: 'lan_' + '9'.repeat(32), role: 'cluster_host' }),
  ];
  const groups = localityGroups(nodes, TIME);
  assert.deepEqual(groups.thunderbolt.get(TB), ['node_hitman', 'node_imac']);
  assert.deepEqual(groups.lan.get(LAN), ['node_hitman', 'node_imac', 'node_pc'], 'stale devices are not near anyone');
  assert.equal(groups.lan.has(OTHER_LAN), false, 'a network only one device reports is not a group');
  assert.deepEqual(nearbyDevices('node_hitman', groups), [{ node_id: 'node_imac', link: 'thunderbolt' }, { node_id: 'node_pc', link: 'lan' }]);
  assert.deepEqual(nearbyDevices('node_remote', groups), []);
  const [studio, lonely] = clusterCandidates(nodes, TIME, groups);
  assert.equal(studio.name, 'Studio'); assert.equal(studio.size, 3); assert.equal(studio.link, 'thunderbolt');
  assert.deepEqual(studio.members.map(member => [member.node_id, member.link]), [['node_imac', 'thunderbolt'], ['node_pc', 'lan']]);
  assert.equal(studio.combined_memory_bytes, (16 + 16 + 32) * 2 ** 30);
  assert.deepEqual(studio.inference, CLUSTER_INFERENCE_STATUS);
  assert.equal(studio.inference.enabled, false, 'sharded inference is not claimed before a verified shared-model run');
  assert.equal(lonely.size, 1); assert.equal(lonely.link, null);
});

test('owner device list reports roles, nearby devices and cluster candidates without addresses', async () => {
  const nodes = [node('node_' + 'a'.repeat(32), { tb: [TB], role: 'cluster_host', name: 'Studio' }), node('node_' + 'b'.repeat(32), { tb: [TB] })];
  const restImpl = async (pathname) => {
    const url = new URL(pathname, 'http://fixture.invalid/');
    if (url.pathname === '/orgs') return { body: [{ id: ORG, enabled: true }] };
    if (url.pathname === '/org_members') return { body: [{ org_id: ORG }] };
    if (url.pathname === '/ops_compute_nodes') return { body: nodes };
    return { body: [] };
  };
  const list = await createDeviceService({ restImpl, now: () => TIME }).list({ org_id: ORG }, { actor: { kind: 'owner', user_id: '00000000-0000-4000-8000-000000000003' } });
  const host = list.devices.find(device => device.role === 'cluster_host');
  assert.equal(host.cluster_name, 'Studio');
  assert.deepEqual(host.nearby, [{ node_id: 'node_' + 'b'.repeat(32), link: 'thunderbolt', display_name: 'b'.repeat(32) }]);
  assert.equal(list.clusters.length, 1);
  assert.equal(list.clusters[0].members[0].link, 'thunderbolt');
  assert.ok(!JSON.stringify(list).includes(TB), 'private link IDs stay inside Core');
});

test('two workers on the same computer are never near each other, even with identical locality IDs', () => {
  const same = 'host_' + 'c'.repeat(32);
  const nodes = [node('node_hitman', { tb: [TB], host: same, role: 'cluster_host' }), node('node_simulated', { tb: [TB], host: same }), node('node_far', { lan: OTHER_LAN })];
  const groups = localityGroups(nodes, TIME);
  assert.equal(groups.thunderbolt.size, 0); assert.equal(groups.lan.size, 0);
  assert.deepEqual(nearbyDevices('node_hitman', groups), []);
  assert.equal(clusterCandidates(nodes, TIME, groups)[0].size, 1);
  // A third machine on the same LAN is near both, but the two same-machine workers stay apart.
  const withPc = [...nodes, node('node_pc', { platform: 'win32' })];
  const mixed = localityGroups(withPc, TIME);
  assert.deepEqual(nearbyDevices('node_hitman', mixed), [{ node_id: 'node_pc', link: 'lan' }]);
});

test('machine identifiers are read per platform and never returned raw', () => {
  assert.equal(machineIdentifier({ platform: 'darwin', run: () => '  "IOPlatformUUID" = "ABCDEF01-2345-4678-9ABC-DEF012345678"\n' }), 'ABCDEF01-2345-4678-9ABC-DEF012345678');
  assert.equal(machineIdentifier({ platform: 'win32', run: () => '    MachineGuid    REG_SZ    0f1e2d3c-4b5a-4968-8776-655443322110\r\n' }), '0f1e2d3c-4b5a-4968-8776-655443322110');
  assert.equal(machineIdentifier({ platform: 'linux', readFile: () => '0123456789abcdef0123456789abcdef\n' }), '0123456789abcdef0123456789abcdef');
  assert.equal(machineIdentifier({ platform: 'linux', readFile: () => { throw new Error('none'); } }), null);
  assert.match(hostId(ORG, 'ABCDEF01-2345-4678-9ABC-DEF012345678'), /^host_[0-9a-f]{32}$/);
});
