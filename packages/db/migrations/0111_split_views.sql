-- Split views: the records of a module in small tables side by side. `basis` says whether the
-- parts are values of one pick list or user field, or sets of criteria. Each part keeps its columns.
CREATE TABLE split_views (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  created_by text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) > 0 AND length(name) <= 100),
  basis text NOT NULL CHECK (basis IN ('field', 'criteria')),
  field text,
  per_part integer NOT NULL CHECK (per_part BETWEEN 1 AND 100),
  parts jsonb NOT NULL CHECK (jsonb_typeof(parts) = 'array'),
  access text NOT NULL CHECK (access IN ('only_me', 'everyone', 'selected')),
  shared_users jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(shared_users) = 'array'),
  shared_roles jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(shared_roles) = 'array'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK ((basis = 'field') = (field IS NOT NULL))
);
CREATE INDEX split_views_module ON split_views (organization_id, module);

-- The split view a person wants to see first in a module.
CREATE TABLE split_view_defaults (
  organization_id uuid NOT NULL,
  user_id text NOT NULL,
  module text NOT NULL,
  view_id uuid NOT NULL,
  PRIMARY KEY (organization_id, user_id, module),
  FOREIGN KEY (organization_id, view_id) REFERENCES split_views (organization_id, id)
    ON DELETE CASCADE
);
CREATE INDEX split_view_defaults_view ON split_view_defaults (organization_id, view_id);

ALTER TABLE split_views OWNER TO crm_owner;
ALTER TABLE split_view_defaults OWNER TO crm_owner;
ALTER TABLE split_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE split_view_defaults ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON split_views TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON split_view_defaults TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON split_views TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON split_view_defaults TO crm_app;
