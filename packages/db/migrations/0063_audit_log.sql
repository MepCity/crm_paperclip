-- Who changed which setting. Changes of records stay in the record history; the page joins both.
CREATE TABLE audit_log (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL,
  actor_id text NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 200),
  area text NOT NULL CHECK (length(area) BETWEEN 1 AND 60),
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 60),
  module text CHECK (length(module) BETWEEN 1 AND 100),
  target_id text CHECK (length(target_id) BETWEEN 1 AND 200),
  target_name text CHECK (length(target_name) BETWEEN 1 AND 300),
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX audit_log_newest ON audit_log (organization_id, occurred_at DESC, id DESC);
CREATE INDEX audit_log_target ON audit_log (organization_id, area, target_id, occurred_at DESC);

ALTER TABLE audit_log OWNER TO crm_owner;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_log TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
-- Append-only: the application can neither change nor remove an entry.
GRANT SELECT, INSERT ON audit_log TO crm_app;
