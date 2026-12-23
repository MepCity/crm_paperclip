-- Groups of menu entries for teams. No row with `is_default` means the ready-made menu; it gets a
-- row with its first change. Being in a teamspace opens no module.
CREATE TABLE teamspaces (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  is_default boolean NOT NULL DEFAULT false,
  name text NOT NULL CHECK (length(name) <= 100 AND (is_default OR btrim(name) <> '')),
  name_key text NOT NULL,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  icon text NOT NULL DEFAULT '' CHECK (length(icon) <= 4),
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  -- Of the ready-made menu: what existed at the last change. Later modules join it by themselves.
  known jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(known) = 'array'),
  admin_user_id text NOT NULL,
  everyone boolean NOT NULL DEFAULT true CHECK (everyone OR NOT is_default),
  subjects jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(subjects) = 'array'),
  position integer NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, name_key)
);
CREATE UNIQUE INDEX teamspaces_default ON teamspaces (organization_id) WHERE is_default;

-- The teamspace each person has open.
CREATE TABLE teamspace_users (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id text NOT NULL,
  current text NOT NULL CHECK (length(current) BETWEEN 1 AND 100),
  PRIMARY KEY (organization_id, user_id)
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['teamspaces', 'teamspace_users'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
