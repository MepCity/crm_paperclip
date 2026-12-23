-- When a saved report is sent, and what each run did (A5-20). Runs go through the job queue.
CREATE TABLE report_schedules (
  organization_id uuid NOT NULL,
  report_id text NOT NULL CHECK (length(report_id) BETWEEN 1 AND 200),
  frequency text NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  time_of_day text NOT NULL CHECK (time_of_day ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  weekday smallint CHECK (weekday BETWEEN 0 AND 6),
  month_day smallint CHECK (month_day BETWEEN 1 AND 31),
  recipients jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(recipients) = 'array'),
  active boolean NOT NULL DEFAULT true,
  next_run_at timestamptz,
  created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, report_id)
);

CREATE TABLE report_schedule_runs (
  organization_id uuid NOT NULL,
  report_id text NOT NULL CHECK (length(report_id) BETWEEN 1 AND 200),
  due_at timestamptz NOT NULL,
  ran_at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CHECK (outcome IN ('sent', 'not_sent', 'failed')),
  reason text CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 100),
  PRIMARY KEY (organization_id, report_id, due_at)
);

ALTER TABLE report_schedules OWNER TO crm_owner;
ALTER TABLE report_schedules ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON report_schedules TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON report_schedules TO crm_app;

ALTER TABLE report_schedule_runs OWNER TO crm_owner;
ALTER TABLE report_schedule_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON report_schedule_runs TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON report_schedule_runs TO crm_app;
