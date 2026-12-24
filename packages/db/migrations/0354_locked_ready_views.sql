-- Ready-made views an administrator locked: everybody else sees their own columns and order.
CREATE TABLE locked_ready_views (
  organization_id uuid NOT NULL,
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  view_id text NOT NULL CHECK (length(view_id) BETWEEN 1 AND 100),
  PRIMARY KEY (organization_id, module, view_id)
);

ALTER TABLE locked_ready_views OWNER TO crm_owner;
ALTER TABLE locked_ready_views ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON locked_ready_views TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, DELETE ON locked_ready_views TO crm_app;
