-- Finished calls of the REST API, counted by the hour (ADR 0035). `route` is the path with the
-- names of its parameters, never their values.
CREATE TABLE api_usage (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  hour timestamptz NOT NULL,
  method text NOT NULL CHECK (method IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD')),
  route text NOT NULL CHECK (length(route) <= 200),
  module text NOT NULL DEFAULT '' CHECK (length(module) <= 100),
  user_id text NOT NULL,
  done integer NOT NULL CHECK (done >= 0),
  failed integer NOT NULL CHECK (failed >= 0),
  PRIMARY KEY (organization_id, hour, method, route, module, user_id)
);

ALTER TABLE api_usage OWNER TO crm_owner;
ALTER TABLE api_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON api_usage TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON api_usage TO crm_app;
