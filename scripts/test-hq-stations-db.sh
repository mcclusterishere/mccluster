#!/usr/bin/env bash
# Builds the HQ stations schema in a throwaway local Postgres (16+) as the real API roles, applies the pending
# migration twice, and runs its behaviour tests. With KEEP_DB=<name> the database is left for the end-to-end
# harness (scripts/e2e/hq-stations.e2e.mjs) instead of being dropped. Never production.
# Usage:
#   PGHOST=127.0.0.1 PGPORT=5497 PGUSER=postgres scripts/test-hq-stations-db.sh
set -euo pipefail
export PGOPTIONS="${PGOPTIONS:--c client_min_messages=warning}"
cd "$(dirname "$0")/.."
DB="${KEEP_DB:-hq_stations_test_$$}"
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" >/dev/null
psql -q -v ON_ERROR_STOP=1 -d postgres -c "create database $DB" >/dev/null
if [ -z "${KEEP_DB:-}" ]; then trap 'psql -q -d postgres -c "drop database if exists $DB" >/dev/null' EXIT; fi
apply() { psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1" >/dev/null; echo "applied $1"; }
apply supabase/tests/supabase_api_roles.stub.sql
apply supabase/tests/hq_stations.stub.sql
apply supabase/migrations/20261002061056_action_network_gamification_v1.sql
apply supabase/migrations/20261103182544_learning_evidence_v1.sql
apply supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql
# applying twice must be harmless
apply supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/hq_stations.behaviour.sql
# the rollback must apply cleanly too, then the migration again
if [ -z "${KEEP_DB:-}" ]; then
  apply supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.rollback.sql
  apply supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql
fi
echo "hq stations db: ok"
