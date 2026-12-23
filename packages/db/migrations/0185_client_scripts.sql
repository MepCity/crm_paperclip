-- Code of administrators that runs in the browser of the people who open a page (ADR 0034).
-- One switch per organization; no row means on.
CREATE TABLE client_code_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE client_scripts (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  name_key text NOT NULL,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  page text NOT NULL CHECK (page IN ('create', 'edit', 'clone', 'detail', 'list')),
  event text NOT NULL
    CHECK (event IN ('load', 'change', 'save', 'field', 'before_update', 'before_view_change')),
  field text CHECK ((event = 'field') = (field IS NOT NULL)),
  code text NOT NULL DEFAULT '' CHECK (octet_length(code) <= 102400),
  resource_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(resource_ids) = 'array'),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  revision integer NOT NULL DEFAULT 1,
  -- The last run that failed: when, for whom, why.
  last_failure jsonb,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, name_key)
);
CREATE INDEX client_scripts_place ON client_scripts (organization_id, module, page) WHERE active;

CREATE TABLE client_script_versions (
  organization_id uuid NOT NULL,
  script_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  content jsonb NOT NULL,
  restored_from integer,
  saved_by text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, script_id, version),
  FOREIGN KEY (organization_id, script_id)
    REFERENCES client_scripts (organization_id, id) ON DELETE CASCADE
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['client_code_settings', 'client_scripts', 'client_script_versions'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
