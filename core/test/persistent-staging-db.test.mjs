import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOwnerWorkspaceDatabase, WORKSPACE_FIXTURE_ORG } from './helpers/owner-workspace-db.mjs';

const modulePath = process.env.PGLITE_MODULE_PATH;

test('persistent staging keeps its database across restarts and applies the schema once', { skip: !modulePath && 'PGLITE_MODULE_PATH not set' }, async t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mccluster-persist-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'pgdata');
  const first = await createOwnerWorkspaceDatabase({ modulePath, dataDir });
  await first.query("insert into public.ops_compute_nodes(id,org_id,display_name,public_key_pem,key_fingerprint,protocol_version,agent_version,state) values('node_'||repeat('a',32),$1,'Kept device','pem','fp','mccluster-compute/1','test','online')", [WORKSPACE_FIXTURE_ORG]);
  await first.close();
  assert.ok(fs.existsSync(`${dataDir}.schema-ready`));
  assert.equal((fs.statSync(dataDir).mode & 0o777), 0o700);
  const second = await createOwnerWorkspaceDatabase({ modulePath, dataDir });
  const rows = (await second.query("select display_name from public.ops_compute_nodes where id='node_'||repeat('a',32)")).rows;
  assert.deepEqual(rows.map(row => row.display_name), ['Kept device'], 'devices survive a restart');
  assert.equal((await second.query('select count(*)::int as n from public.orgs')).rows[0].n, 1, 'fixture rows are not inserted twice');
  await second.close();
});

test('a half-built persistent database is refused, not silently reused', { skip: !modulePath && 'PGLITE_MODULE_PATH not set' }, async t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mccluster-persist-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'pgdata');
  fs.mkdirSync(dataDir); fs.writeFileSync(path.join(dataDir, 'PG_VERSION'), '17');
  await assert.rejects(createOwnerWorkspaceDatabase({ modulePath, dataDir }), /Incomplete staging database/);
  await assert.rejects(createOwnerWorkspaceDatabase({ modulePath, dataDir: 'relative/pgdata' }), /absolute/);
});
