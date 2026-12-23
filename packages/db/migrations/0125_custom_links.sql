-- Links an administrator puts on the record page of a module. The address may contain fields of
-- the record as ${Module.Field}; it is filled in and checked again every time it is opened.
CREATE TABLE custom_links (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 50),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 250),
  url text NOT NULL CHECK (length(url) BETWEEN 1 AND 3000),
  encoding text NOT NULL,
  -- Profiles whose members see the link. A deleted profile stays here without effect.
  profile_ids uuid[] NOT NULL CHECK (cardinality(profile_ids) > 0),
  revision integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX custom_links_name ON custom_links (organization_id, module, lower(name));

ALTER TABLE custom_links OWNER TO crm_owner;
ALTER TABLE custom_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON custom_links TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON custom_links TO crm_app;
