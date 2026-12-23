-- Sign-ins of the members of an organization, one row for each organization of the user.
CREATE TABLE login_history (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 200),
  occurred_at timestamptz NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('success', 'failed')),
  ip_address text CHECK (length(ip_address) BETWEEN 1 AND 100),
  user_agent text CHECK (length(user_agent) BETWEEN 1 AND 500),
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX login_history_newest ON login_history (organization_id, occurred_at DESC, id DESC);

ALTER TABLE login_history OWNER TO crm_owner;
ALTER TABLE login_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON login_history TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT ON login_history TO crm_app;
