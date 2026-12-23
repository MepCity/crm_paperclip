-- What the admin tools deleted for good. The audit log says who changed what in the settings;
-- this list keeps each item with its feature after the item itself is gone.
CREATE TABLE admin_tool_deletions (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid NOT NULL,
  tool text NOT NULL CHECK (tool IN
    ('templates', 'views', 'workflows', 'reports', 'roles', 'profiles', 'webforms')),
  module text CHECK (length(module) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 300),
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX admin_tool_deletions_newest
  ON admin_tool_deletions (organization_id, occurred_at DESC, id DESC);

ALTER TABLE admin_tool_deletions OWNER TO crm_owner;
ALTER TABLE admin_tool_deletions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON admin_tool_deletions TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT ON admin_tool_deletions TO crm_app;
