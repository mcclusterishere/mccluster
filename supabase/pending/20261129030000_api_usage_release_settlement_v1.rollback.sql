-- Rollback for 20261129030000_api_usage_release_settlement_v1.sql. Fails if zero-unit release rows exist; delete
-- nothing to make it pass: decide what to do with those audit rows first.
begin;
alter table public.api_usage_events drop constraint if exists api_usage_events_units_check;
alter table public.api_usage_events add constraint api_usage_events_units_check check (units > 0);
commit;
