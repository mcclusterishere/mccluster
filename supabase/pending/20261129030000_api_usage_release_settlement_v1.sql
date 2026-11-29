-- Developer API metering: let a released (failed) request settle, so its reserved credits are refunded.
--
-- Status: PENDING. Not applied anywhere. Found by the staged metering proof (scripts/db/test-api-metering-staging.mjs).
--
-- The bug, live in production since 20260913040002: api_settle_usage(..., p_release => true) settles a failed request at
-- 0 units and records it in api_usage_events, but api_usage_events has CHECK (units > 0). The insert raises, the whole
-- settlement rolls back, the reservation stays 'reserved' and its credits stay debited. The Worker
-- (workers/mccluster/src/platform-api-metered.js) calls the release with .catch(() => {}), so nothing reports it: every
-- failed metered request permanently charges the developer. No consumer exists in production yet (0 rows), so no
-- developer has been charged this way.
--
-- The fix keeps the audit row and allows zero units only for a request that did not succeed.
begin;
alter table public.api_usage_events drop constraint if exists api_usage_events_units_check;
alter table public.api_usage_events add constraint api_usage_events_units_check
  check (units > 0 or (units = 0 and (status_code is null or status_code >= 400)));
commit;
