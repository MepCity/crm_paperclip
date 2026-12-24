-- The ready dashboard gets a row, under a key of its own, once somebody changes it. Its name must
-- not clash with a dashboard of the person who happened to change it first.
DROP INDEX dashboards_name;
CREATE UNIQUE INDEX dashboards_name ON dashboards (organization_id, created_by, lower(name))
  WHERE deleted_at IS NULL AND idempotency_key NOT LIKE 'ready:%';

-- A dashboard no longer has a period over all its components: each one keeps the shown days itself.
UPDATE dashboards SET period = NULL, revision = revision + 1,
  components = (SELECT coalesce(jsonb_agg(part || jsonb_build_object('period', dashboards.period)
      ORDER BY place), '[]'::jsonb)
    FROM jsonb_array_elements(components) WITH ORDINALITY AS list(part, place))
WHERE jsonb_typeof(period) IN ('string', 'object');

-- Favourites and last views of ready reports that were replaced follow the report in their place.
INSERT INTO report_user_state (organization_id, user_id, report_id, favorite, viewed_at)
SELECT organization_id, user_id, 'sample-report-' || new, bool_or(favorite), max(viewed_at)
FROM report_user_state JOIN (VALUES (1, 61), (2, 64), (3, 64), (4, 62), (5, 64), (6, 61), (7, 64),
  (8, 66), (9, 66), (10, 68), (11, 66), (12, 70), (13, 71)) AS moved (old, new)
  ON report_id = 'sample-report-' || old
GROUP BY organization_id, user_id, new
ON CONFLICT (organization_id, user_id, report_id) DO UPDATE SET
  favorite = report_user_state.favorite OR excluded.favorite,
  viewed_at = greatest(report_user_state.viewed_at, excluded.viewed_at);
DELETE FROM report_user_state WHERE report_id ~ '^sample-report-([1-9]|1[0-3])$';
