-- When a function runs by itself (ADR 0032). Runs go through the job queue.
CREATE TABLE function_schedules (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  function_id uuid NOT NULL,
  -- Day and time of day on the organization's clock.
  start_date text NOT NULL CHECK (start_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  start_time text NOT NULL CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  repeat jsonb NOT NULL CHECK (jsonb_typeof(repeat) = 'object'),
  "end" jsonb NOT NULL CHECK (jsonb_typeof("end") = 'object'),
  active boolean NOT NULL DEFAULT true,
  finished boolean NOT NULL DEFAULT false,
  -- The administrator whose rights its runs have.
  owner_id text NOT NULL,
  next_run_at timestamptz,
  runs_made integer NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  -- A function cannot be deleted while a schedule runs it.
  FOREIGN KEY (organization_id, function_id) REFERENCES functions (organization_id, id)
);
CREATE UNIQUE INDEX function_schedules_name ON function_schedules (organization_id, lower(name));

ALTER TABLE function_schedules OWNER TO crm_owner;
ALTER TABLE function_schedules ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON function_schedules TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON function_schedules TO crm_app;
