#!/usr/bin/env bash
# Disposable-PostgreSQL proof for supabase/pending/20261129020000_ops_ontology_refresh_incremental_v1.sql.
# Needs a PostgreSQL 16 server you can throw away: PGHOST/PGPORT/PGUSER point at it. Creates and drops its own database.
# Never point this at Supabase.
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${PGHOST:-}" in *supabase*) echo "refusing to run against Supabase" >&2; exit 2;; esac
DB="ontology_refresh_$$"
psql -d postgres -qc "create database $DB" >/dev/null
trap 'psql -d postgres -qc "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
export PGDATABASE="$DB"
run() { psql -q -v ON_ERROR_STOP=1 -f "$1" >/tmp/ontology-refresh-$$.log 2>&1 || { echo "FAIL $1"; grep -v NOTICE /tmp/ontology-refresh-$$.log | tail -5; exit 1; }; echo "ok   $1"; }

run supabase/tests/ops_ontology_graph_v2.stub.sql
run supabase/migrations/20260919053445_operational_ontology_v1.sql
run supabase/pending/20261125010000_ops_ontology_graph_v2.sql
run supabase/tests/ops_ontology_graph_v2.behaviour.sql
run supabase/pending/20261129020000_ops_ontology_refresh_incremental_v1.sql
run supabase/pending/20261129020000_ops_ontology_refresh_incremental_v1.sql   # re-apply is a no-op
run supabase/tests/ops_ontology_refresh_incremental.behaviour.sql

# Concurrent triggers: session A holds the refresh open; session B, fired while A runs, must coalesce (busy) and not wait.
HOUSE=00000000-0000-4000-8000-000000000001
psql -qAt -c "update public.work_orders set title = title || ' (concurrency)' where org_id = '$HOUSE'" >/dev/null
( psql -qAt -v ON_ERROR_STOP=1 -c "begin; select public.ops_ontology_refresh_incremental_service('$HOUSE','hourly',false,null)->>'status'; select pg_sleep(3); commit;" > /tmp/ontology-refresh-a-$$.txt ) &
A=$!
sleep 1
T0=$(date +%s%N)
B=$(psql -qAt -c "select public.ops_ontology_refresh_incremental_service('$HOUSE','manual',false,null)->>'status'")
T1=$(date +%s%N)
wait $A
A_STATUS=$(grep -E '^(applied|unchanged|failed|busy)$' /tmp/ontology-refresh-a-$$.txt | head -1)
B_MS=$(( (T1 - T0) / 1000000 ))
[ "$A_STATUS" = "applied" ] || { echo "FAIL concurrency: holder status '$A_STATUS'"; exit 1; }
[ "$B" = "busy" ] || { echo "FAIL concurrency: second trigger status '$B'"; exit 1; }
[ "$B_MS" -lt 1500 ] || { echo "FAIL concurrency: second trigger waited ${B_MS}ms"; exit 1; }
AFTER=$(psql -qAt -c "select public.ops_ontology_refresh_incremental_service('$HOUSE','hourly',false,null)->>'status'")
[ "$AFTER" = "unchanged" ] || { echo "FAIL concurrency: follow-up should be unchanged, got '$AFTER'"; exit 1; }
echo "ok   concurrency: holder=applied, second trigger=busy in ${B_MS}ms, follow-up=unchanged"

psql -qAt -c "select 'runs: ' || string_agg(status || '/' || trigger || '/' || runtime_ms || 'ms/lag=' || coalesce(lag_seconds::text,'-') || '(' || coalesce(lag_basis,'-') || ')', ', ' order by id) from private.ops_ontology_refresh_runs where org_id = '$HOUSE'"

run supabase/pending/20261129020000_ops_ontology_refresh_incremental_v1.rollback.sql
run supabase/tests/ops_ontology_refresh_incremental.after-rollback.sql
run supabase/pending/20261129020000_ops_ontology_refresh_incremental_v1.sql   # re-apply after rollback
echo "PASS ontology incremental refresh (disposable PostgreSQL $(psql -qAt -c 'show server_version'))"
