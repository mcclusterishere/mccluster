import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setup } from '../test/helpers.mjs';
import { openOwnerPilot } from '../src/owner-pilot.mjs';

const page = readFileSync(new URL('../staging/owner-pilot.html', import.meta.url));
const js = readFileSync(new URL('../staging/owner-pilot-ui.js', import.meta.url));
const type = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8' };

export async function servePilot({ dir, port = 4184 } = {}) {
  const access = randomUUID();
  const pilot = openOwnerPilot(dir, () => setup());
  let origin;
  const server = createServer(async (req, res) => {
    const send = (status, format, body) => { res.writeHead(status, {
      'Content-Type': type[format], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"
    }); res.end(body); };
    const json = (status, obj) => send(status, 'json', JSON.stringify(obj));
    if (req.headers.host !== new URL(origin).host) return json(403, { error: 'Loopback host required' });
    if (req.method === 'GET' && req.url === '/') return send(200, 'html', page);
    if (req.method === 'GET' && req.url === '/ui.js') return send(200, 'js', js);
    if (req.method !== 'POST' || req.url !== '/action') return json(404, { error: 'Not found' });
    if (req.headers.origin !== origin || req.headers['x-fixture-key'] !== access ||
        req.headers['content-type'] !== 'application/json') return json(403, { error: 'Fixture access denied' });
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) return json(413, { error: 'Request too large' });
        chunks.push(chunk);
      }
      const { action, data } = JSON.parse(Buffer.concat(chunks).toString());
      return json(200, await pilot.command(action, data));
    } catch (e) { return json(400, { error: e.message }); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); });
  origin = 'http://127.0.0.1:' + server.address().port;
  return { server, origin, access, url: origin + '/#' + access };
}

if (process.argv[1] && new URL(import.meta.url).pathname.endsWith('/owner-pilot.mjs') &&
    resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const { url } = await servePilot({ dir: resolve('outreach-data', 'owner-pilot') });
  console.log('Local fixture only. Open ' + url);
}
