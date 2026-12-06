import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { addressClass, checkEndpoints, parseEndpoint, startRelay } from '../staging/tb-relay.mjs';

test('the relay listens only on loopback or Thunderbolt link-local unless the owner allows the LAN', () => {
  assert.equal(addressClass('127.0.0.1'), 'loopback');
  assert.equal(addressClass('169.254.10.20'), 'link-local');
  assert.equal(addressClass('192.168.1.5'), 'private-lan');
  assert.equal(addressClass('8.8.8.8'), 'public');
  assert.doesNotThrow(() => checkEndpoints(parseEndpoint('169.254.10.20:57641'), parseEndpoint('127.0.0.1:57640')));
  assert.throws(() => checkEndpoints(parseEndpoint('192.168.1.5:57641'), parseEndpoint('127.0.0.1:57640')), /--allow-lan/);
  assert.doesNotThrow(() => checkEndpoints(parseEndpoint('192.168.1.5:57641'), parseEndpoint('127.0.0.1:57640'), { allowLan: true }));
  assert.throws(() => checkEndpoints(parseEndpoint('0.0.0.0:57641'), parseEndpoint('127.0.0.1:57640'), { allowLan: true }), /must be loopback/);
  assert.throws(() => checkEndpoints(parseEndpoint('8.8.8.8:1'), parseEndpoint('127.0.0.1:1'), { allowLan: true }), /must be loopback/);
  assert.throws(() => parseEndpoint('localhost:80'), /IPv4:port/);
});

test('bytes pass through unchanged in both directions', async t => {
  const echo = net.createServer(socket => socket.pipe(socket)); echo.listen(0, '127.0.0.1'); await once(echo, 'listening');
  t.after(() => echo.close());
  const relay = startRelay({ listen: { host: '127.0.0.1', port: 0 }, to: { host: '127.0.0.1', port: echo.address().port } });
  await once(relay.server, 'listening'); t.after(() => relay.close());
  const client = net.connect(relay.server.address().port, '127.0.0.1'); await once(client, 'connect');
  const payload = Buffer.from([0x16, 0x03, 0x01, 0x00, 0xff, 0x00, 0x42]);
  client.write(payload);
  const [reply] = await once(client, 'data');
  assert.deepEqual(reply, payload);
  client.destroy();
});
