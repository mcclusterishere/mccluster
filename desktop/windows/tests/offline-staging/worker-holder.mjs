// STAGING ONLY. Inherited stdin/stdout, no listener, file store or real enrollment.
// Node's standard Ed25519 implementation keeps an export-capable KeyObject in
// this process. No protocol command exports that private key or accepts raw sign input.
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { once } from 'node:events';

const MAX_LINE = 2048;
const AUDIENCE = 'mccluster.windows.prime-local';
const MODEL = 'qwen2.5:0.5b';
const DOMAIN = { issue: 'McCluster offline issuance proof v1', operation: 'McCluster offline local proof v1' };
const HEX = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const POSITIVE = /^[1-9][0-9]{0,18}$/;
const DEADLINE = /^[1-9][0-9]{0,12}$/;
const key = generateKeyPairSync('ed25519');
const der = key.publicKey.export({ format: 'der', type: 'spki' });
const fingerprint = data => createHash('sha256').update(data).digest('hex');
const workerId = hash => 'node_' + hash.slice(0,32);

function validFields(kind, f, workerHash) {
  if (kind === 'issue') {
    return f.length === 14 && HEX.test(f[0]) && f[1] === AUDIENCE && [2,3,4,7,9].every(i => UUID.test(f[i])) &&
      f[5] === workerId(workerHash) && f[6] === workerHash && HEX.test(f[8]) && POSITIVE.test(f[10]) &&
      BigInt(f[10]) <= 9223372036854775807n && f[11] === 'chat.send,history.read' && f[12] === '900000' && DEADLINE.test(f[13]);
  }
  return kind === 'operation' && f.length === 10 && [0,1,8].every(i => HEX.test(f[i])) && UUID.test(f[2]) &&
    f[4] === 'prime-local' && f[5] === workerId(workerHash) && UUID.test(f[6]) && DEADLINE.test(f[9]) &&
    ((f[3] === 'chat.send' && f[7] === MODEL) || (f[3] === 'history.read' && f[7] === '-'));
}

function fromBase64(value, size) {
  if (typeof value !== 'string' || value.length !== Math.ceil(size / 3) * 4) return null;
  const decoded = Buffer.from(value, 'base64');
  return decoded.length === size && decoded.toString('base64') === value ? decoded : null;
}

function handle(line) {
  if (!/^[\x21-\x7e\t]+$/.test(line)) return 'DENIED';
  const [op, ...args] = line.split('\t');
  const read = op === 'verify-issue' || op === 'verify-operation';
  if (!read && op !== 'issue' && op !== 'operation') return 'DENIED';
  const kind = read ? op.slice(7) : op, fields = read ? args.slice(2) : args;
  const spki = read ? fromBase64(args[0],44) : der;
  if (!spki || !validFields(kind,fields,fingerprint(spki))) return 'DENIED';
  const bytes = Buffer.from([DOMAIN[kind], 'worker', ...fields].join('\n'), 'ascii');
  if (!read) return 'SIG\t' + sign(null,bytes,key.privateKey).toString('base64');
  const signature = fromBase64(args[1],64);
  if (!signature) return 'DENIED';
  const pub = createPublicKey({ key: spki, format: 'der', type: 'spki' });
  if (pub.asymmetricKeyType !== 'ed25519' || !pub.export({ format: 'der', type: 'spki' }).equals(spki)) return 'DENIED';
  return verify(null,bytes,pub,signature) ? 'OK' : 'DENIED';
}

async function write(text) {
  if (!process.stdout.write(text + '\n')) await once(process.stdout,'drain');
}

await write('READY\t' + der.toString('base64'));
let pending = Buffer.alloc(0), oversize = false;
for await (const chunk of process.stdin) {
  let start = 0;
  while (start < chunk.length) {
    const end = chunk.indexOf(10,start), complete = end >= 0;
    const part = chunk.subarray(start,complete ? end : chunk.length);
    if (pending.length + part.length > MAX_LINE) oversize = true;
    if (!oversize) pending = Buffer.concat([pending,part]);
    if (complete) {
      let result = 'DENIED';
      if (!oversize) {
        try { result = handle(pending.toString('latin1')); } catch { /* bounded refusal */ }
      }
      await write(result);
      pending = Buffer.alloc(0); oversize = false;
    }
    start = complete ? end + 1 : chunk.length;
  }
}
