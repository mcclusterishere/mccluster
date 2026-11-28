// Disposable protocol test. No GPU, listener, account or external libraries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../worker-holder.mjs',import.meta.url));
const hex = () => randomBytes(32).toString('hex');
async function holder(t) {
  const child = spawn(process.execPath,[script],{stdio:['pipe','pipe','pipe'],windowsHide:true});
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const exit = once(child,'exit');
  t.after(async () => { child.stdin.end(); const [code] = await exit; assert.equal(code,0); });
  const ready = (await lines.next()).value.split('\t');
  assert.equal(ready.length,2); assert.equal(ready[0],'READY');
  const key = createPublicKey({key:Buffer.from(ready[1],'base64'),format:'der',type:'spki'});
  assert.equal(key.asymmetricKeyType,'ed25519');
  const hash = createHash('sha256').update(key.export({format:'der',type:'spki'})).digest('hex');
  const send = async (...fields) => {
    child.stdin.write(fields.join('\t') + '\n');
    return (await lines.next()).value;
  };
  return {send,key,hash,spki:ready[1],node:'node_' + hash.slice(0,32)};
}
const issue = w => [hex(),'mccluster.windows.prime-local',randomUUID(),randomUUID(),randomUUID(),w.node,
  w.hash,randomUUID(),hex(),randomUUID(),'1','chat.send,history.read','900000',String(Date.now()+10000)];
const operation = (w,scope) => [hex(),hex(),randomUUID(),scope,'prime-local',w.node,randomUUID(),
  scope === 'chat.send' ? 'qwen2.5:0.5b' : '-',hex(),String(Date.now()+10000)];
function changed(fields,i,value) { const copy = [...fields]; copy[i] = value; return copy; }

test('actual independent Ed25519 verification binds canonical LF fields, role, domain and enrolled public key', async t => {
  const a = await holder(t), b = await holder(t);
  assert.notEqual(a.spki,b.spki);
  for (const [op,domain,fields] of [
    ['issue','McCluster offline issuance proof v1',issue(a)],
    ['operation','McCluster offline local proof v1',operation(a,'chat.send')],
    ['operation','McCluster offline local proof v1',operation(a,'history.read')]
  ]) {
    const answer = await a.send(op,...fields);
    const sig = answer.split('\t')[1]; assert.match(answer,/^SIG\t/);
    const bytes = Buffer.from([domain,'worker',...fields].join('\n'));
    assert.ok(verify(null,bytes,a.key,Buffer.from(sig,'base64')));
    assert.equal(verify(null,bytes,b.key,Buffer.from(sig,'base64')),false);
    assert.equal(verify(null,Buffer.from([domain,'profile',...fields].join('\n')),a.key,Buffer.from(sig,'base64')),false);
    assert.equal(await b.send('verify-'+op,a.spki,sig,...fields),'OK');
    assert.equal(await a.send('verify-'+op,b.spki,sig,...fields),'DENIED');
    assert.equal(await a.send('verify-'+op,a.spki,sig,...changed(fields,0,hex())),'DENIED');
    assert.equal(await b.send(op,...fields),'DENIED');
  }
});

test('child refuses generic signing, export, extra fields, unsupported scope, noncanonical input and oversize frames', async t => {
  const a = await holder(t), f = issue(a), r = operation(a,'chat.send');
  for (const data of [['export-private'],['sign',hex()],['issue',...f,'extra'],['issue',...changed(f,10,'01')],
    ['issue',...changed(f,11,'chat.send,history.read,admin')],['issue',...changed(f,12,'900001')],
    ['operation',...changed(r,4,'ovh')],['operation',...changed(r,3,'worker.exec')],
    ['operation',...changed(r,7,'qwen3-vl:4b')],['operation',...changed(r,8,'a'.repeat(63))],
    ['operation',...changed(r,8,'é'.repeat(64))],['operation',...changed(r,8,'x'.repeat(2400))]]) {
    assert.equal(await a.send(...data),'DENIED');
  }
  assert.match(await a.send('operation',...r),/^SIG\t/);
});
