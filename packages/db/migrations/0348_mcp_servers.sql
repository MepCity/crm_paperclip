-- MCP servers (ADR 0062): who may use one, which clients people connected, and their tokens.

-- Only servers whose access list was changed have a row; without one a server is for everybody.
CREATE TABLE mcp_servers (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  server text NOT NULL CHECK (length(server) BETWEEN 1 AND 60),
  -- [{ kind: user | group | role | profile, id }]; null is everybody
  audience jsonb CHECK (jsonb_typeof(audience) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (organization_id, server)
);

-- A client that a person let in. It goes with the membership and does not come back with a new one.
CREATE TABLE mcp_grants (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  user_id uuid NOT NULL,
  server text NOT NULL CHECK (length(server) BETWEEN 1 AND 60),
  client_id text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 4000),
  client_name text NOT NULL CHECK (length(client_name) BETWEEN 1 AND 100),
  scopes text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Null until the client traded its code for tokens; until then the person sees no connection.
  connected_at timestamptz,
  last_used_at timestamptz,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, user_id)
    REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX mcp_grants_user_idx ON mcp_grants (organization_id, user_id, server);

-- SHA-256 of random values; the values themselves are stored nowhere. Used codes and refresh tokens
-- stay until they expire, because one that comes back means that somebody else has it.
CREATE TABLE mcp_tokens (
  organization_id uuid NOT NULL,
  token_hash text NOT NULL CHECK (length(token_hash) = 64),
  grant_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('code', 'access', 'refresh')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  -- Of a code only: what the token request has to repeat.
  code_challenge text,
  redirect_uri text,
  PRIMARY KEY (organization_id, token_hash),
  CHECK ((kind = 'code') = (code_challenge IS NOT NULL AND redirect_uri IS NOT NULL)),
  FOREIGN KEY (organization_id, grant_id) REFERENCES mcp_grants (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX mcp_tokens_grant_idx ON mcp_tokens (organization_id, grant_id);
CREATE INDEX mcp_tokens_expiry_idx ON mcp_tokens (organization_id, expires_at);

ALTER TABLE mcp_servers OWNER TO crm_owner;
ALTER TABLE mcp_servers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mcp_servers TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON mcp_servers TO crm_app;

ALTER TABLE mcp_grants OWNER TO crm_owner;
ALTER TABLE mcp_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mcp_grants TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON mcp_grants TO crm_app;

ALTER TABLE mcp_tokens OWNER TO crm_owner;
ALTER TABLE mcp_tokens ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mcp_tokens TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON mcp_tokens TO crm_app;

-- Connections older than this are over: somebody took a lock off the account or put one on. It is
-- on the account because connections of every organization end, as sessions do.
ALTER TABLE users ADD COLUMN connections_ended_at timestamptz;
