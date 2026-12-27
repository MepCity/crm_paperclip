ALTER TABLE mail_mailboxes ADD COLUMN address text CHECK (
  address = btrim(address) AND length(address) <= 254
    AND address ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
);

CREATE TABLE mail_oauth_attempts (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  state_hash text NOT NULL CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  sealed_verifier text NOT NULL CHECK (sealed_verifier ~ '^v1(\.[A-Za-z0-9_-]*){4}$'),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (organization_id, user_id),
  FOREIGN KEY (organization_id, user_id) REFERENCES memberships (organization_id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX mail_oauth_attempts_session_idx ON mail_oauth_attempts (session_id);

ALTER TABLE mail_oauth_attempts OWNER TO crm_owner;
ALTER TABLE mail_oauth_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mail_oauth_attempts TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON mail_oauth_attempts TO crm_app;
