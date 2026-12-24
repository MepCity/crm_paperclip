-- Apps beside the CRM itself (ADR 0059). A row says that the organization installed the app; without
-- one it is not there. Removing an app removes the row and nothing that the app holds.
CREATE TABLE installed_apps (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  app text NOT NULL CHECK (app ~ '^[a-z]{1,30}$'),
  installed_by text NOT NULL,
  installed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, app)
);
ALTER TABLE installed_apps OWNER TO crm_owner;
ALTER TABLE installed_apps ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON installed_apps TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, DELETE ON installed_apps TO crm_app;

-- Somebody who does not want the entry of Projects in the menu while that app is not installed.
ALTER TABLE teamspace_users ADD COLUMN projects_hidden boolean NOT NULL DEFAULT false;
