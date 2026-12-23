-- Connected workflows (ADR 0038): one process over the records of several modules. `draft` is what
-- is being edited, `published` what runs.
CREATE TABLE connected_workflows (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  module text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  draft jsonb,
  published jsonb,
  published_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, module),
  CHECK (draft IS NOT NULL OR published IS NOT NULL),
  CHECK (NOT active OR published IS NOT NULL)
);
CREATE UNIQUE INDEX connected_workflows_name ON connected_workflows (organization_id, lower(name));

-- A record takes part in a workflow once, in the group of the primary record it goes back to
-- (`group_id` names that record's own row).
CREATE TABLE connected_records (
  organization_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  module text NOT NULL,
  record_id text NOT NULL,
  group_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, workflow_id, module, record_id),
  FOREIGN KEY (organization_id, workflow_id)
    REFERENCES connected_workflows (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX connected_records_group
  ON connected_records (organization_id, workflow_id, group_id, module, created_at);

-- Their actions run and are logged like those of a workflow rule; the log goes with the workflow.
ALTER TABLE automation_runs ADD COLUMN connected_id uuid;
ALTER TABLE automation_runs ADD CONSTRAINT automation_runs_connected
  FOREIGN KEY (organization_id, connected_id)
  REFERENCES connected_workflows (organization_id, id) ON DELETE CASCADE;
ALTER TABLE automation_runs DROP CONSTRAINT automation_runs_source;
ALTER TABLE automation_runs ADD CONSTRAINT automation_runs_source
  CHECK (num_nonnulls(rule_id, blueprint_id, wizard_id, connected_id) = 1);
CREATE UNIQUE INDEX automation_runs_connected_event
  ON automation_runs (organization_id, event_key, connected_id) WHERE connected_id IS NOT NULL;
CREATE INDEX automation_runs_connected_log
  ON automation_runs (organization_id, connected_id, created_at DESC) WHERE connected_id IS NOT NULL;

ALTER TABLE connected_workflows OWNER TO crm_owner;
ALTER TABLE connected_records OWNER TO crm_owner;
ALTER TABLE connected_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE connected_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON connected_workflows TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON connected_records TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON connected_workflows TO crm_app;
GRANT SELECT, INSERT ON connected_records TO crm_app;
