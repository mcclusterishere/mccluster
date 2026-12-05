import test from 'node:test';
import assert from 'node:assert/strict';
import { handleComputeApi } from '../src/compute-api.js';
import * as economics from '../../../js/compute/economics.mjs';

const call = (path, init) => handleComputeApi(new Request('https://api.mccluster.org' + path, init), {});
const post = (body) => call('/v1/compute/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('the economics are published without a key or a database, and say what a credit is', async () => {
  const res = await call('/v1/compute/economics');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.version, economics.VERSION);
  assert.equal(body.credits, '1000 MCC = $1.00');
  assert.equal(body.hardware['rtx-4090'].estimatedNcuPerSecond, 1);
  assert.ok(body.verification.llm.method);
  assert.deepEqual(body.versions, economics.VERSIONS);
  assert.equal(body.verification.llm.conclusive, false);
  assert.match(body.status, /provisional/);
  assert.ok(body.operators.contributor && body.dataPolicies.confidential);
  assert.match(body.pricingRule, /compute_retail_microusd/);
});

test('a quote is the engine\'s quote, to the micro-dollar', async () => {
  const quantities = { paramsB: 8, bits: 4, tokensIn: 500, tokensOut: 1000 };
  const res = await post({ kind: 'llm', quantities, utilization: 0.4 });
  assert.equal(res.status, 200);
  const body = await res.json();
  const expected = economics.quote({ kind: 'llm', quantities, utilization: 0.4 });
  assert.equal(body.microUsd, expected.microUsd);
  assert.deepEqual(body.lines, expected.lines);
  assert.equal(body.live, false);
  assert.equal(body.dataPolicy, 'confidential', 'confidential unless the customer chooses public');
  assert.equal((await (await post({ kind: 'llm', quantities, dataPolicy: '__proto__' })).json()).dataPolicy, 'confidential');
});

test('v1.3: a quote on your own hardware costs nothing, and says ownership is checked at lease time', async () => {
  const quantities = { paramsB: 8, bits: 4, tokensIn: 500, tokensOut: 1000 };
  const body = await (await post({ kind: 'llm', quantities, operator: 'self' })).json();
  assert.equal(body.credits, 0);
  assert.equal(body.microUsd, 0);
  assert.equal(body.metered, false);
  assert.equal(body.ownershipVerified, false);
  assert.match(body.note, /enrolled to your own org/);
  assert.equal(body.work.ncu, economics.workNcu('llm', quantities).ncu, 'the work is still counted');
  const other = await (await post({ kind: 'llm', quantities, operator: 'owner' })).json();
  assert.ok(other.credits >= 1, 'only "self" is free; any other operator name prices normally');
  const catalog = await (await call('/v1/compute/economics')).json();
  assert.match(catalog.ownedHardware, /Owning the hardware is the credit/);
  assert.equal(catalog.operators.self.metered, false);
});

test('a quote refuses unknown kinds, inherited names and out-of-range quantities', async () => {
  for (const body of [{ kind: 'mining' }, { kind: '__proto__' }, { kind: 'constructor' }, { kind: 'llm', quantities: { paramsB: 1e9 } }, { kind: 'llm', quantities: { tokensOut: -1 } }]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
  const big = await call('/v1/compute/quote', { method: 'POST', body: 'x'.repeat(5000) });
  assert.equal(big.status, 413);
});

test('the key-protected compute routes are unchanged: no database, no answer', async () => {
  assert.equal(await call('/v1/compute/balance'), null);
});
