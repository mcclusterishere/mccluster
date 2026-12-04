# Hand-off to Dot: private staging for PR #821 on OVH, and two Shiloh Mac receipts

Revision 3, 2026-11-23, after an independent four-lens review (33 confirmed findings applied) and a recheck pass (31 confirmed resolved, 2 completed here, 6 new findings applied, among them the production preview-gateway port clash). Records: `evidence\2026-11-22-prime\dot-handoff-review-findings.json` and `dot-handoff-recheck-findings.json`.

Fixed values used throughout: fixture org id `00000000-0000-4000-8000-000000000001` (the spec's fixture org; never look up or reuse the production org id); PostgREST path proxy port `4797`; staging gateway port `4798`.

Approved by Matthew in chat on 2026-11-23: one staging hostname on the existing Cloudflare zone, served by the existing `cloudflared` on the OVH host to a second, loopback-bound Core compute gateway running PR #821 head `e996acf2f5a2d560262fdf382d5b60664163904d`, with its own isolated database, behind a Cloudflare Access policy that admits only Shiloh. Dot executes; Prime's session wrote this and does nothing on OVH or the Macs for it.

Companion files in the same folder: `RC-821-RELEASE-CANDIDATE.md` (review of the head), `RC-821-NATIVE-PG-CONCURRENCY-SPEC.md` (fixture load order and the two-session checks; revision 2), `SHILOH-MACS-ENROLLMENT-RUNBOOK.md` (per-Mac commands written for production; this brief overrides its URL, checkout, manifest and token).

## Hard boundaries

- Production stays as it is: `/etc/mccluster/core.env`, the production units, `compute.mccluster.org`, `core.mccluster.org`, the production Supabase project, the Worker. Nothing here reads or edits them. No production secret is reused. The staging gateway runs as its own user that cannot read `core.env` (verified in step 3).
- No VPS port opens; every new listener binds `127.0.0.1` and is reached only through the outbound tunnel. No firewall, SSH or auth setting changes. No kernel or OS reinstall.
- No merge or production deploy of #821 or #823. The staging checkout is a separate path; the pending SQL is applied only to the staging database.
- No credential, token, JWT, secret, password or private key goes into Git, a URL, a chat message, a setup JSON, a shell command line, shell history or a log. Secrets are generated on the host and live only in root-owned files with the modes given below. Use `curl -K <curlrc>` files for authenticated calls, never tokens in arguments or exported variables.
- The staging hostname is named by the owner in chat before any DNS or ingress change. `staging-compute.mccluster.org` below is the proposed placeholder.
- Macs are enrolled only against the staging hostname, with distinct names and their own keys. Production enrolment is a later, separate owner decision.
- Teardown is the default (step 7). Keeping anything is the owner's decision, asked in chat.
- If anything here contradicts what you find on the host, stop and report rather than improvise. Read-only first, write second, one change at a time.

## 0. Preconditions on the OVH host (read-only)

```bash
systemctl status cloudflared --no-pager | head -n 5
sudo sed -n '1,80p' /etc/cloudflared/config.yml        # tunnel id, existing ingress rules; do not edit yet
node --version; git --version
systemctl list-units 'mccluster-*' --no-pager          # production units, for reference only
ss -ltnp | grep -E ':(3000|4797|4798|5432)\b'          # expected: no output (ports this brief will use)
ss -ltn | grep -vE '127\.0\.0\.1|\[::1\]' > /tmp/listeners-before.txt; cat /tmp/listeners-before.txt
free -g; df -h /; nproc
```

Ports used below: PostgreSQL `127.0.0.1:5432`, PostgREST `127.0.0.1:3000`, PostgREST path proxy `127.0.0.1:4797`, staging gateway `127.0.0.1:4798`. Production Core uses 4096 (opencode), 4777 (broker), 4788 (compute gateway), 4789 (smsgate relay), 4790 (adapter), 4791 (browser), **4799 (preview gateway)** and 11434 (Ollama); none of those may be reused. Confirm roughly 2 GB RAM and 5 GB disk free beyond production.

## 1. Isolated PostgreSQL on the host (loopback only)

```bash
sudo apt-get install -y postgresql postgresql-contrib     # listens on 127.0.0.1 and ::1 by default; leave it so
sudo -u postgres psql                                     # interactive: passwords are set with \password, never on a command line
```

Inside `psql`:

```sql
create role mccluster_staging_authenticator login noinherit;
\password mccluster_staging_authenticator          -- type a value from `openssl rand -hex 24`; it goes only here and into /etc/postgrest/staging.conf
create database mccluster_staging_821 owner postgres;
\c mccluster_staging_821
```

Still inside `psql`, run the bootstrap block from `RC-821-NATIVE-PG-CONCURRENCY-SPEC.md` section 0 verbatim (it creates `anon`, `authenticated`, `service_role`, the `auth`/`private`/`extensions` schemas, `pgcrypto` in `extensions`, and grants `usage` on `extensions` and `public` to the three roles), then:

```sql
grant anon, authenticated, service_role to mccluster_staging_authenticator;
\q
```

Check out the head under its own path and load the eleven fixture files in the spec's order with `ON_ERROR_STOP`. File 7 is loaded only up to the ontology tables:

```bash
sudo git clone https://github.com/mcclusterishere/mccluster.git /opt/mccluster-staging
sudo git -C /opt/mccluster-staging fetch origin pull/821/head:pr-821
sudo git -C /opt/mccluster-staging checkout e996acf2f5a2d560262fdf382d5b60664163904d
cd /opt/mccluster-staging
P="sudo -u postgres psql -d mccluster_staging_821 -v ON_ERROR_STOP=1"
$P -f supabase/replay_migrations/0072_org_helper_replay_foundation.sql
$P -f supabase/replay_migrations/20260912071000_compute_node_protocol.sql
$P -f supabase/migrations/20260919020830_compute_gateway_hardening_live_reconcile.sql
$P -f supabase/migrations/20260919021007_compute_capability_concurrency_live_reconcile.sql
$P -f supabase/migrations/20260919021013_compute_crypto_search_path_reconcile.sql
$P -f supabase/migrations/20261020210718_compute_lease_authority_v2.sql
sed -n '60p' supabase/migrations/20260919053445_operational_ontology_v1.sql   # must be: create table if not exists public.ops_ontology_types (
sed -n '1,59p' supabase/migrations/20260919053445_operational_ontology_v1.sql > /tmp/07-ontology-head.sql && $P -f /tmp/07-ontology-head.sql
$P -f supabase/migrations/20260919043433_operator_local_ai_chat.sql
$P -f supabase/migrations/20260927222835_resident_ai_durable_vps_turn.sql
$P -f supabase/pending/compute_owner_enrollment_v1.sql
$P -f supabase/pending/compute_owner_workspace_v1.sql
$P -c "grant all on all tables in schema public to service_role;"
```

Seed the fixture org `00000000-0000-4000-8000-000000000001` (slug `mccluster`), one owner and one member as in the spec, then the smoke check, which must return `null` (not an error) before anything else:

```bash
$P -c "set role service_role; select public.compute_claim_task_v4('node_missing', '{ai.chat}', '{qwen3.8b.local}', 120);"
```

Then run the two-session checks in the spec (sections 1 to 8) and record pass, fail or skipped per check with the observed rows. These are the native-PostgreSQL concurrency proofs the PR says PGlite could not give.

## 2. PostgREST in front of the staging database

The Core store speaks PostgREST (`/rest/v1/<table>`, `/rest/v1/rpc/<fn>`, `Prefer: resolution=merge-duplicates`, `on_conflict`). Real PostgREST only; the PR #823 shim is not used here (it is not in the #821 checkout and exercises no role switching).

**PostgREST, pinned release.**

```bash
sudo useradd --system --shell /usr/sbin/nologin postgrest
# download the pinned release tarball AND its published sha256 from the PostgREST GitHub release page; verify before extracting
sha256sum -c postgrest-<version>-linux-static-x64.tar.xz.sha256 && tar -xJf postgrest-<version>-linux-static-x64.tar.xz && sudo install -m 0755 postgrest /usr/local/bin/postgrest
sudo install -d -m 0750 -o root -g postgrest /etc/postgrest
sudo install -m 0640 -o root -g postgrest /dev/null /etc/postgrest/staging.conf
```

Edit `/etc/postgrest/staging.conf` (with an editor, never via `echo`):

```
db-uri = "postgres://mccluster_staging_authenticator:<password from step 1>@127.0.0.1:5432/mccluster_staging_821"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "<openssl rand -hex 32, at least 32 characters>"
server-host = "127.0.0.1"
server-port = 3000
```

Unit `postgrest-staging.service`: `User=postgrest`, `ExecStart=/usr/local/bin/postgrest /etc/postgrest/staging.conf`, `NoNewPrivileges=true`, `ProtectSystem=strict`, `PrivateTmp=true`, `Restart=on-failure`, `WantedBy=multi-user.target`. Enable and start. Record the binary's sha256 and the unit name in the evidence.

Mint the staging `service_role` JWT on the host, from the secret in the config file, into a root-only file (no web tool, no `echo`, no chat):

```bash
sudo node -e 'const fs=require("fs"),c=require("crypto");const s=fs.readFileSync("/etc/postgrest/staging.conf","utf8").match(/jwt-secret\s*=\s*"([^"]+)"/)[1];const b=o=>Buffer.from(JSON.stringify(o)).toString("base64url");const h=b({alg:"HS256",typ:"JWT"}),p=b({role:"service_role",iss:"staging-821"});fs.writeFileSync("/root/staging.jwt",h+"."+p+"."+c.createHmac("sha256",s).update(h+"."+p).digest("base64url"),{mode:0o600})'
```

The Core sends `apikey` always and `authorization: Bearer …` only when the key is given as the legacy variable (`core/src/supabase.mjs`), so step 3 uses `SUPABASE_SERVICE_ROLE_KEY`, never `SUPABASE_SECRET_KEY`.

Path prefix: the Core appends `/rest/v1/`, so a loopback proxy strips it. Install no web server (the Debian nginx and Caddy packages start a public `:80` listener by default). Use a Node proxy under its own hardened unit instead. `/opt/mccluster-staging-proxy/proxy.mjs` (root:root 0644):

```js
import http from 'node:http';
const UP = 'http://127.0.0.1:3000';
http.createServer((req, res) => {
  if (!req.url.startsWith('/rest/v1/')) { res.writeHead(404); return res.end(); }
  const target = new URL(req.url.slice('/rest/v1'.length), UP);
  const up = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', () => { res.writeHead(502); res.end(); });
  req.pipe(up);
}).listen(4797, '127.0.0.1');
```

Unit `mccluster-staging-rest-proxy.service`: `User=mccluster-staging` (created in step 3; create the user first if you reach this step earlier), `ExecStart=/usr/bin/node /opt/mccluster-staging-proxy/proxy.mjs`, `NoNewPrivileges=true`, `ProtectSystem=strict`, `PrivateTmp=true`, `Restart=on-failure`, `WantedBy=multi-user.target`. After starting it and PostgREST, run the listener diff at once: `ss -ltn | grep -vE '127\.0\.0\.1|\[::1\]' | diff /tmp/listeners-before.txt -` must print nothing. (If a web server is ever used instead, remove its default site before the first start and run the same diff immediately.)

Verification, with curlrc files so no token touches a command line:

```bash
sudo install -m 0600 /dev/null /root/staging-jwt.curlrc    # editor: header = "apikey: <jwt>"  and  header = "authorization: Bearer <jwt>"
sudo curl -sK /root/staging-jwt.curlrc "http://127.0.0.1:4797/rest/v1/ops_compute_nodes?select=id&limit=1"   # expected: []
curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:4797/rest/v1/ops_compute_nodes?select=id&limit=1"  # expected: 401 or a permission error, never []
```

## 3. Staging Core compute gateway from `e996acf2`

Dedicated user and state, so the staging gateway shares nothing with production:

```bash
sudo useradd --system --home-dir /var/lib/mccluster-staging --create-home --shell /usr/sbin/nologin mccluster-staging
sudo chmod 0700 /var/lib/mccluster-staging
sudo install -m 0600 -o root -g root /dev/null /etc/mccluster/staging.env
```

Edit `/etc/mccluster/staging.env` (staging values only; copy the JWT from `/root/staging.jwt` with the editor):

```
SUPABASE_URL=http://127.0.0.1:4797
SUPABASE_SERVICE_ROLE_KEY=<staging service_role JWT>
MCCLUSTER_ORG_ID=00000000-0000-4000-8000-000000000001
CORE_COMPUTE_HOST=127.0.0.1
CORE_COMPUTE_PORT=4798
CORE_COMPUTE_ENROLL_TOKEN=<openssl rand -hex 32>
CORE_COMPUTE_ADMIN_TOKEN=<openssl rand -hex 32>
CORE_OWNER_AI_WORKSPACE_ENABLED=1
CORE_COMPUTE_ALLOW_LEGACY_ENROLL=1
```

Do not set `SUPABASE_SECRET_KEY` (if both are set, the Core omits the Authorization header and PostgREST treats it as `anon`). `CORE_OWNER_AI_WORKSPACE_ENABLED=1` turns on #821's gateway behaviour; `CORE_COMPUTE_ALLOW_LEGACY_ENROLL=1` keeps the shared-token door open only until both Macs have enrolled (step 5b closes it). The Devices pane (single-use credentials) needs the Worker and Control Room from #821, which are not part of this staging.

Unit `mccluster-staging-compute-gateway.service`: start from `core/systemd/mccluster-compute-gateway.service` and change exactly these lines: `Description=` says staging; `User=mccluster-staging`, `Group=mccluster-staging`; delete `SupplementaryGroups=mccluster-work`; `Environment=HOME=/var/lib/mccluster-staging`; `Environment=CORE_COMPUTE_PORT=4798` (replacing 4788); `EnvironmentFile=/etc/mccluster/staging.env`; `WorkingDirectory=/opt/mccluster-staging/core`; `ExecStart=/usr/bin/node /opt/mccluster-staging/core/src/compute/gateway.mjs`; `ReadWritePaths=/var/lib/mccluster-staging`. Keep every other hardening line. Enable and start.

Verify and record:

```bash
systemctl show mccluster-staging-compute-gateway -p Environment -p User
ss -ltnp | grep 4798                                                    # 127.0.0.1:4798 only
curl -s http://127.0.0.1:4798/health                                     # mccluster-compute-gateway, protocol mccluster-compute/1
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4798/v1/compute/nodes   # 401 without the admin token
sudo -u mccluster-staging cat /etc/mccluster/core.env                    # expected: Permission denied
```

No staging runner, broker or Ollama adapter is needed on the host: the Macs bring their own adapters; the gateway and the SQL do the scheduling.

## 4. Hostname, tunnel ingress and Access

0. **Owner names the hostname in chat first** (proposed `staging-compute.mccluster.org`). Do not route DNS for a name the owner has not written. Use the owner's exact name everywhere below and record it in the evidence.
1. In `/etc/cloudflared/config.yml`, add one ingress rule **above** the catch-all: `- hostname: <owner's name>` → `service: http://127.0.0.1:4798`. Change nothing else.
2. `cloudflared tunnel route dns <existing tunnel id> <owner's name>`, then `sudo systemctl restart cloudflared`. Confirm production `https://core.mccluster.org/health` and `https://compute.mccluster.org/health` still answer 200 afterwards.
3. In Cloudflare Zero Trust, create an Access application for the hostname with a single **Bypass** policy whose rule is Shiloh's current public **IPv4 and IPv6** egress addresses (the Macs may reach Cloudflare over IPv6; a missing family makes Access challenge those requests). Do not use an Allow or WARP policy: the node agent follows no redirects, holds no cookies and cannot present an Access service token.
4. Verify from each Mac the way the agent would: `curl -sS -o /dev/null -w '%{http_code}\n' --max-redirs 0 https://<owner's name>/health` must print 200 (302 means the Bypass rule does not match that Mac's egress). From anywhere else: not 200. On the host: `ss -ltn | grep -vE '127\.0\.0\.1|\[::1\]' | diff /tmp/listeners-before.txt -` must print nothing; keep both outputs for the evidence.

If Shiloh's residential IP changes later, the symptom on the Macs is repeated `compute_node_loop_error` with no HTTP status; the Bypass rule is what to update.

## 5. The two Macs (Mac mini, iMac)

Prerequisites on each: Apple Silicon macOS, Node 20+, Ollama on `127.0.0.1:11434`, `ollama pull qwen3:8b`, and the head checked out:

```bash
git clone https://github.com/mcclusterishere/mccluster.git && cd mccluster
git fetch origin pull/821/head:pr-821 && git checkout e996acf2f5a2d560262fdf382d5b60664163904d
```

Distinct names: `shiloh-mac-mini`, `shiloh-imac`. Each Mac generates its own Ed25519 key; nothing is copied between them. The manifest is the PR's canonical Mac manifest `core/node-manifests/owner-macos-metal.json`, copied to `~/Library/Application Support/McCluster Node/capabilities.json` with only `labels.site` changed to the Mac's name; leave `labels.role`, `max_leases` (1), the implementation `qwen3.8b.local` and the executor `http://127.0.0.1:4790` as the file has them. Do not use `ovh-primary.json`.

Enrol with Door A from `SHILOH-MACS-ENROLLMENT-RUNBOOK.md` section 3, with these substitutions: the `e996acf2` checkout above; `MCCLUSTER_COMPUTE_URL=https://<owner's name>`; `MCCLUSTER_ORG_ID=00000000-0000-4000-8000-000000000001`; the staging token read on the host with `sudo grep '^CORE_COMPUTE_ENROLL_TOKEN=' /etc/mccluster/staging.env` and typed into a hidden prompt on the Mac. macOS Terminal runs zsh, where the runbook's bash `read -s -p` form does not work; use `read -rs 'MCCLUSTER_NODE_ENROLL_TOKEN?one-time enrolment token: '` in zsh (or run the whole Door A block under `bash`), then `[ -n "$MCCLUSTER_NODE_ENROLL_TOKEN" ] || echo 'empty: redo the prompt'` before starting the agent. Start the adapter with `MCCLUSTER_OLLAMA_MODEL=qwen3:8b MCCLUSTER_OLLAMA_IMPLEMENTATIONS=qwen3.8b.local=qwen3:8b`. Expected: `compute_node_enroll_only_done` with a `node_…` id per Mac; `unset MCCLUSTER_NODE_ENROLL_TOKEN` immediately after; then signed heartbeats every 30 s.

Deviation to record: Door A bypasses #821's installer, so the Macs advertise `qwen3.8b.local` without the 4K benchmark gate that `MACOS-NODE.md` makes a precondition for publishing a model capability, and the token travels through the agent's environment rather than the installer's stdin path. Neither Mac may be called a verified M1 worker from this proof; write "legacy-token enrolment, no installer benchmark receipt" in the evidence. If the benchmark module (`core/macos/benchmark.mjs`) can be run against local Ollama and its receipt saved beside `capabilities.json` as `measured-inference.json`, include it; otherwise record `benchmark: not run`.

**5b. Close the enrolment door once both Macs are in.** On the host, edit `/etc/mccluster/staging.env`: set `CORE_COMPUTE_ALLOW_LEGACY_ENROLL=0` and replace `CORE_COMPUTE_ENROLL_TOKEN` with a fresh `openssl rand -hex 32`; `sudo systemctl restart mccluster-staging-compute-gateway`. Confirm both nodes keep heartbeating (`last_seen_at` advances) and that `curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:4798/v1/compute/enroll` is now 401 (`SCOPED_ENROLLMENT_REQUIRED`). Record "enrol token rotated, legacy door closed".

On the host:

```bash
sudo -u postgres psql -d mccluster_staging_821 -c "select id, display_name, state, inventory->>'platform' as platform, labels->>'hardware_mode' as hardware_mode, last_seen_at from public.ops_compute_nodes order by display_name;"
```

Both rows `online`, `platform darwin`, fresh `last_seen_at`. `hardware_mode` becomes `gpu-verified` only after the adapter's `/api/ps` evidence shows a model loaded in Metal memory.

## 6. One harmless, node-pinned job per Mac, and the receipt

The Control Room's node-pinned receipts need the Worker and Control Room from #821, which this staging does not include; the SQL-layer equivalent is a task pinned by `requirements.node_id`, which `compute_claim_task_v4` enforces (a pinned task is never claimed by another node). Prepare `/root/staging-admin.curlrc` (mode 0600) containing `header = "authorization: Bearer <CORE_COMPUTE_ADMIN_TOKEN>"`, then submit one task per Mac:

```bash
sudo curl -sK /root/staging-admin.curlrc -X POST http://127.0.0.1:4798/v1/compute/tasks \
  -H 'content-type: application/json' -H 'idempotency-key: shiloh-mac-mini-hello-1' \
  -d '{"org_id":"00000000-0000-4000-8000-000000000001","capability":"ai.chat","implementation":"qwen3.8b.local","requirements":{"node_id":"<mac mini node id>"},"input":{"prompt":"Reply with exactly: HELLO FROM SHILOH MAC MINI","num_predict":64,"think":false},"max_attempts":1}'
```

Repeat with the iMac's node id and its own idempotency key. Read the receipt rows:

```bash
sudo -u postgres psql -d mccluster_staging_821 -c "select t.id, t.status, t.locked_by_node_id, t.attempts, l.id as lease_id, l.implementation, l.started_at, l.completed_at, t.output->>'model' as model, t.output->'usage' as usage, left(t.output->>'content',80) as content from public.ops_compute_tasks t join public.ops_compute_leases l on l.task_id=t.id order by t.created_at desc limit 4;"
```

Per Mac, record: node id and key fingerprint, display name, `platform`, `hardware_mode`, model name as the adapter reported it plus the digest from `ollama show qwen3:8b` on that Mac, Ollama version, generation tokens per second from `usage`, lease id, started and completed times, and the answer text. Negative check: a task pinned to the mini must never show `locked_by_node_id` = the iMac, and vice versa.

Optional disconnect check: stop the iMac agent mid-task. Its lease row stays `running` until `expires_at` (last lease heartbeat + 120 s) passes **and** another live node (the mini, polling) calls `compute_claim_task_v4`; that call marks the lease `expired` (`last_error = 'lease expired'`) and, because `attempts` (1) is not below `max_attempts` (1), sets the task `failed` directly. It never returns to `queued`, so no node can pick it up and there is no second lease or result row. Record `ops_compute_leases.status = 'expired'`, `ops_compute_tasks.status = 'failed'`, `last_error = 'compute lease expired'`, one lease row for the task, and that the mini's agent was running during the wait.

EXO split inference stays out of this proof entirely.

## 7. Teardown (default)

Drop `mccluster_staging_821` and the `mccluster_staging_authenticator` role; stop and disable `mccluster-staging-compute-gateway`, `mccluster-staging-rest-proxy` and `postgrest-staging`, remove their three unit files and `systemctl daemon-reload`; remove `/etc/mccluster/staging.env`, `/etc/postgrest/staging.conf`, `/root/staging.jwt`, `/root/staging-jwt.curlrc`, `/root/staging-admin.curlrc`, `/tmp/listeners-before.txt`, `/tmp/07-ontology-head.sql`; `rm -rf /opt/mccluster-staging /opt/mccluster-staging-proxy /var/lib/mccluster-staging`; `userdel mccluster-staging; userdel postgrest`; remove `/usr/local/bin/postgrest`; remove the ingress rule and the DNS record; delete the Access application; remove the PostgreSQL package if nothing else uses it. Then run the listener diff once more (must print nothing) and `systemctl list-units 'mccluster-*'` to show the production units unchanged. Keeping any of it is the owner's decision, asked in chat; if the owner says keep, record exactly what stays, that it is a disposable fixture holding the two Macs' enrolment keys, and the date it must be reviewed.

## Evidence to return

- Preconditions output (ports, listeners before, units, versions, memory, disk).
- Native PostgreSQL check results per the spec, pass/fail/skipped with observed rows; the smoke `null`.
- Which PostgREST option ran; the PostgREST binary sha256 and unit name; the two verify results (`[]` with the JWT, refusal without).
- Staging gateway: `Environment`/`User` from `systemctl show`, `/health`, the 401 check, the `Permission denied` on `core.env`.
- Tunnel: the owner-named hostname, the one added ingress rule (hostname and port only), production health still 200 after the cloudflared restart, the Access Bypass rule's address families, the from-Mac `--max-redirs 0` 200s and the from-elsewhere refusal, the listener diff (empty).
- The two `ops_compute_nodes` rows, the two receipt rows, the per-Mac model digest and Ollama version, the deviation note on the benchmark gate, "enrol token rotated, legacy door closed", and the disconnect check if run.
- Teardown confirmation, or the owner's keep decision verbatim.
- Anything that deviated from this brief and why.

Nothing in the evidence may contain the enrol token, admin token, JWT, JWT secret, database password or any private key.
