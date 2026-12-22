-- "Run this at time T" for automation rules. A general job runner may replace this table.
CREATE TABLE automation_timers (
  organization_id uuid NOT NULL,
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 300),
  run_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  claimed_until timestamptz,
  last_error text,
  PRIMARY KEY (organization_id, key)
);
CREATE INDEX automation_timers_due ON automation_timers (organization_id, run_at);
ALTER TABLE automation_timers OWNER TO crm_owner;
ALTER TABLE automation_timers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON automation_timers TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON automation_timers TO crm_app;
