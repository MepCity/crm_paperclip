-- Calendar preferences of each user: week start, working days and working hours.
CREATE TABLE calendar_preferences (
  organization_id uuid NOT NULL,
  user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 200),
  week_starts_on smallint NOT NULL CHECK (week_starts_on BETWEEN 0 AND 6),
  work_days smallint[] NOT NULL CHECK (
    cardinality(work_days) BETWEEN 1 AND 7 AND work_days <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]
  ),
  work_start text NOT NULL CHECK (work_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  work_end text NOT NULL CHECK (work_end ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id),
  CHECK (work_end > work_start)
);

ALTER TABLE calendar_preferences OWNER TO crm_owner;
ALTER TABLE calendar_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON calendar_preferences TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE ON calendar_preferences TO crm_app;
