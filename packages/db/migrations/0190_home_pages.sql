-- Home pages an organization builds and gives to people. The `manager` row holds what was changed
-- about the ready-made page of everybody whose role has roles below it; no row means unchanged.
CREATE TABLE home_pages (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  kind text NOT NULL DEFAULT 'custom' CHECK (kind IN ('custom', 'manager')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  name_key text NOT NULL,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  components jsonb NOT NULL CHECK (jsonb_typeof(components) = 'array'),
  subjects jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(subjects) = 'array'),
  enabled boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, name_key)
);
CREATE UNIQUE INDEX home_pages_manager ON home_pages (organization_id) WHERE kind = 'manager';

-- What one person chose: the page opened last and the components of their own page. NULL means
-- that they have not chosen yet.
CREATE TABLE home_page_users (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id text NOT NULL,
  selected text CHECK (length(selected) BETWEEN 1 AND 100),
  components jsonb CHECK (jsonb_typeof(components) = 'array'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  PRIMARY KEY (organization_id, user_id)
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['home_pages', 'home_page_users'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
