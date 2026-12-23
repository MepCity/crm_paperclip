-- Values an organization keeps outside its records, in groups (ADR 0035).
CREATE TABLE variable_groups (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  api_name text NOT NULL CHECK (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,49}$'),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  -- The group every organization has; it cannot be removed.
  is_default boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX variable_groups_api_name ON variable_groups (organization_id, lower(api_name));
CREATE UNIQUE INDEX variable_groups_default ON variable_groups (organization_id) WHERE is_default;

CREATE TABLE variables (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  api_name text NOT NULL CHECK (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,49}$'),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  type text NOT NULL CHECK (type IN ('text', 'integer', 'percent', 'decimal', 'currency', 'date',
    'datetime', 'email', 'phone', 'url', 'textarea', 'checkbox', 'long')),
  value text CHECK (length(value) <= 5000),
  -- Whether e-mail templates may show the value to everybody who writes a message.
  in_templates boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, group_id) REFERENCES variable_groups (organization_id, id)
);
CREATE UNIQUE INDEX variables_api_name ON variables (organization_id, lower(api_name));
CREATE INDEX variables_group ON variables (organization_id, group_id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['variable_groups', 'variables'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
