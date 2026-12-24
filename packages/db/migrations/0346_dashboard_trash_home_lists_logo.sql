-- Deleted dashboards and components can be taken back for 30 days; then they are really removed.
-- A ready-made dashboard keeps its row after that, or it would come back by itself.
ALTER TABLE dashboards ADD COLUMN deleted_by text;
CREATE TABLE deleted_dashboard_components (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  dashboard_id uuid NOT NULL,
  component jsonb NOT NULL CHECK (jsonb_typeof(component) = 'object'),
  deleted_by text NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, dashboard_id)
    REFERENCES dashboards (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX deleted_dashboard_components_dashboard
  ON deleted_dashboard_components (organization_id, dashboard_id);

-- When this person opened the dashboard last, and which of its components they marked.
ALTER TABLE dashboard_user_state
  ADD COLUMN viewed_at timestamptz,
  ADD COLUMN favorite_components text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(favorite_components) <= 100);

-- How a person set up the lists of their home pages: columns, page size, wrapping and widths.
ALTER TABLE home_page_users
  ADD COLUMN lists jsonb CHECK (jsonb_typeof(lists) = 'object');

-- The logo of an organization. The application looks at the first bytes: only pictures a browser
-- cannot run anything from are stored.
CREATE TABLE organization_logos (
  organization_id uuid NOT NULL PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 1048576),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['deleted_dashboard_components', 'organization_logos'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
  END LOOP;
END $$;
GRANT DELETE ON dashboards TO crm_app;
GRANT SELECT, INSERT, DELETE ON deleted_dashboard_components TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON organization_logos TO crm_app;
