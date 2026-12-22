-- Dashboards with their components; favourites and the default dashboard per user.
CREATE TABLE dashboards (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 255),
  description text NOT NULL CHECK (length(description) <= 4000),
  folder text NOT NULL DEFAULT '' CHECK (length(folder) <= 100),
  access text NOT NULL CHECK (access IN ('private', 'selected', 'everyone')),
  shared_users jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(shared_users) = 'array'),
  shared_roles jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(shared_roles) = 'array'),
  period jsonb,
  components jsonb NOT NULL CHECK (jsonb_typeof(components) = 'array'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, idempotency_key)
);
-- Per owner: a taken name must not reveal somebody else's private dashboard.
CREATE UNIQUE INDEX dashboards_name
  ON dashboards (organization_id, created_by, lower(name)) WHERE deleted_at IS NULL;

-- `dashboard_id` is text because the ready-made dashboard has a fixed name instead of a row.
CREATE TABLE dashboard_user_state (
  organization_id uuid NOT NULL,
  user_id text NOT NULL,
  dashboard_id text NOT NULL CHECK (length(dashboard_id) BETWEEN 1 AND 100),
  favorite boolean NOT NULL DEFAULT false,
  is_default boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id, user_id, dashboard_id)
);
CREATE UNIQUE INDEX dashboard_user_state_default
  ON dashboard_user_state (organization_id, user_id) WHERE is_default;

ALTER TABLE dashboards OWNER TO crm_owner;
ALTER TABLE dashboard_user_state OWNER TO crm_owner;
ALTER TABLE dashboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE dashboard_user_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON dashboards TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON dashboard_user_state TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE ON dashboards, dashboard_user_state TO crm_app;
