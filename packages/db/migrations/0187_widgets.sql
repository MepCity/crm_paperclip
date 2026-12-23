-- Small pages of administrators inside ours (ADR 0034): packed files, or an address outside. Every
-- change of what is shown is a version; the row says which one is in use.
CREATE TABLE widgets (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  name_key text NOT NULL,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  type text NOT NULL CHECK (type IN ('web_tab', 'related_list', 'button', 'home')),
  -- The records it is shown on; only for the two types that stand on a record page.
  module text CHECK ((module IS NOT NULL) = (type IN ('related_list', 'button'))),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  revision integer NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, name_key)
);

CREATE TABLE widget_versions (
  organization_id uuid NOT NULL,
  widget_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  hosting text NOT NULL CHECK (hosting IN ('internal', 'external')),
  -- The first page: a path in the package, or a whole address.
  page text NOT NULL CHECK (length(page) BETWEEN 1 AND 2000),
  -- Addresses outside that the files may load from and send to.
  hosts jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(hosts) = 'array'),
  restored_from integer,
  saved_by text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, widget_id, version),
  FOREIGN KEY (organization_id, widget_id)
    REFERENCES widgets (organization_id, id) ON DELETE CASCADE
);

CREATE TABLE widget_files (
  organization_id uuid NOT NULL,
  widget_id uuid NOT NULL,
  version integer NOT NULL,
  path text NOT NULL CHECK (length(path) BETWEEN 1 AND 500),
  content bytea NOT NULL,
  PRIMARY KEY (organization_id, widget_id, version, path),
  FOREIGN KEY (organization_id, widget_id, version)
    REFERENCES widget_versions (organization_id, widget_id, version) ON DELETE CASCADE
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['widgets', 'widget_versions', 'widget_files'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
