-- Actions kept by themselves, which workflow rules and blueprints name by id (ADR 0038). Actions
-- written inside a rule stay where they are: this file changes no stored rule. Going back is
-- "copy into its rules and delete" on the Actions page for every row, then dropping the table.
CREATE TABLE automation_actions (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('field_update', 'create_task', 'add_tags', 'assign_owner',
    'notification', 'email', 'webhook', 'function', 'circuit')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  -- The action as a rule would hold it.
  config jsonb NOT NULL CHECK (config->>'kind' = kind),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX automation_actions_name
  ON automation_actions (organization_id, kind, module, lower(name));
-- What the usage and failure lists of the Actions page read.
CREATE INDEX automation_runs_newest ON automation_runs (organization_id, created_at DESC);

ALTER TABLE automation_actions OWNER TO crm_owner;
ALTER TABLE automation_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON automation_actions TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON automation_actions TO crm_app;
