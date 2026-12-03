#!/usr/bin/env bash
# Builds the HQ free lab / pilot and Creator Studio DAW schema in a throwaway local Postgres (16+) as the real API roles: the stubs, the
# canonical cohort and learning migrations, the HQ stations pending file, then this pending file twice, its
# behaviour tests, its rollback and a re-apply. With KEEP_DB=<name> the database is kept for the staging harness
# (scripts/staging/hq-funnel/serve.mjs) instead of being dropped. Never production.
# Usage:
#   PGHOST=127.0.0.1 PGPORT=5497 PGUSER=postgres scripts/test-hq-free-lab-db.sh
set -euo pipefail
export PGOPTIONS="${PGOPTIONS:--c client_min_messages=warning}"
cd "$(dirname "$0")/.."
DB="${KEEP_DB:-hq_free_lab_test_$$}"
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" >/dev/null
psql -q -v ON_ERROR_STOP=1 -d postgres -c "create database $DB" >/dev/null
if [ -z "${KEEP_DB:-}" ]; then trap 'psql -q -d postgres -c "drop database if exists $DB" >/dev/null' EXIT; fi
apply() { psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1" >/dev/null; echo "applied $1"; }
apply supabase/tests/supabase_api_roles.stub.sql
apply supabase/tests/hq_stations.stub.sql
apply supabase/tests/hq_free_lab.stub.sql
apply supabase/tests/creator_studio_daw.stub.sql
apply supabase/migrations/20261002061056_action_network_gamification_v1.sql
apply supabase/migrations/20261103182544_learning_evidence_v1.sql
apply supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql
apply supabase/pending/20261129120000_hq_free_lab_pilot_v1.sql
apply supabase/pending/20261129180000_creator_studio_daw_v1.sql
# applying twice must be harmless
apply supabase/pending/20261129120000_hq_free_lab_pilot_v1.sql
apply supabase/pending/20261129180000_creator_studio_daw_v1.sql
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/hq_free_lab.behaviour.sql
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/creator_studio_daw.behaviour.sql
if [ -z "${KEEP_DB:-}" ]; then
  apply supabase/pending/20261129180000_creator_studio_daw_v1.rollback.sql
  apply supabase/pending/20261129120000_hq_free_lab_pilot_v1.rollback.sql
  apply supabase/pending/20261129120000_hq_free_lab_pilot_v1.sql
  apply supabase/pending/20261129180000_creator_studio_daw_v1.sql
fi
echo "hq free lab db: ok"
