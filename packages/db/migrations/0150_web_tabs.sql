-- Pages of other sites an organization opens from its menu. `name_key` is the name without case,
-- so two tabs never differ by capitals only. Administrators see every tab, whatever
-- `profile_ids` says.
CREATE TABLE web_tabs (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 50),
  name_key text NOT NULL,
  url text NOT NULL CHECK (url ~* '^https?://' AND length(url) <= 2000),
  parameters jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(parameters) = 'array'),
  profile_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(profile_ids) = 'array'),
  folder text NOT NULL DEFAULT 'root'
    CHECK (folder IN ('root', 'sales', 'activities', 'integrations')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, name_key)
);

ALTER TABLE web_tabs OWNER TO crm_owner;
ALTER TABLE web_tabs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON web_tabs TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON web_tabs TO crm_app;
