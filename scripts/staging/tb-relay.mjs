#!/usr/bin/env node
// Isolated-staging relay between two of the owner's Macs. It copies bytes between one TCP listener and
// one TCP destination and never terminates TLS, so the worker's HTTPS session (and its certificate check
// against the staging Core's own certificate) runs end to end. It never logs payloads, only counts.
//
// On the Mac running the staging Core (listen on its Thunderbolt link-local address only):
//   node tb-relay.mjs --listen 169.254.x.y:57641 --to 127.0.0.1:<staging TLS port>
// On the other Mac (so its worker can keep using https://localhost:<port>):
//   node tb-relay.mjs --listen 127.0.0.1:<staging TLS port> --to 169.254.x.y:57641
//
// Listening addresses are limited to loopback and Thunderbolt/link-local (169.254.0.0/16). A private LAN
// address needs --allow-lan, which must be an explicit owner choice. Public addresses are always refused.
import net from 'node:net';
import { pathToFileURL } from 'node:url';

export function parseEndpoint(value) {
  const match = String(value || '').match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/);
  if (!match || !net.isIPv4(match[1])) throw new Error(`Use IPv4:port, not ${value}`);
  const port = Number(match[2]);
  if (port < 1 || port > 65535) throw new Error('Port out of range.');
  return { host: match[1], port };
}

export function addressClass(host) {
  const [a, b] = host.split('.').map(Number);
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return 'link-local';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private-lan';
  return 'public';
}

export function checkEndpoints(listen, to, { allowLan = false } = {}) {
  for (const [label, endpoint] of [['listen', listen], ['destination', to]]) {
    const kind = addressClass(endpoint.host);
    if (kind === 'public') throw new Error(`The ${label} address must be loopback, Thunderbolt link-local or (with --allow-lan) a private LAN address.`);
    if (kind === 'private-lan' && !allowLan) throw new Error(`The ${label} address is on the LAN. Pass --allow-lan only if you mean to expose this staging relay to your local network.`);
  }
}

export function startRelay({ listen, to, onEvent = () => {} }) {
  let open = 0, total = 0;
  const server = net.createServer(client => {
    open += 1; total += 1;
    const upstream = net.connect(to.port, to.host);
    const close = () => { client.destroy(); upstream.destroy(); };
    client.pipe(upstream); upstream.pipe(client);
    client.on('error', close); upstream.on('error', close);
    client.on('close', () => { open -= 1; upstream.destroy(); });
    upstream.on('close', () => client.destroy());
  });
  server.listen(listen.port, listen.host, () => onEvent({ event: 'relay_ready', listen: `${listen.host}:${listen.port}`, to: `${to.host}:${to.port}` }));
  const timer = setInterval(() => onEvent({ event: 'relay_stats', open_connections: open, total_connections: total }), 60_000);
  timer.unref();
  return { server, close: () => new Promise(resolve => { clearInterval(timer); server.close(resolve); }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  try {
    const listen = parseEndpoint(value('--listen')), to = parseEndpoint(value('--to'));
    checkEndpoints(listen, to, { allowLan: args.includes('--allow-lan') });
    const relay = startRelay({ listen, to, onEvent: event => console.log(JSON.stringify(event)) });
    relay.server.on('error', error => { console.error(JSON.stringify({ event: 'relay_failed', error: error.code || error.message })); process.exit(1); });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => relay.close().then(() => process.exit(0)));
  } catch (error) { console.error(error.message); process.exit(2); }
}
