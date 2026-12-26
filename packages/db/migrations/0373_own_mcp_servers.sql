ALTER TABLE mcp_servers
  ADD COLUMN display_name text CHECK (length(display_name) BETWEEN 1 AND 100),
  ADD COLUMN description text CHECK (length(description) <= 2000),
  ADD COLUMN resource text CHECK (resource ~ '^custom_[A-Za-z0-9_-]{43}$'),
  ADD COLUMN enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN tools jsonb CHECK (jsonb_typeof(tools) = 'array' AND jsonb_array_length(tools) <= 300),
  ADD COLUMN created_at timestamptz,
  ADD COLUMN created_by uuid,
  ADD CONSTRAINT mcp_server_kind CHECK (
    (left(server, 4) <> 'own_' AND display_name IS NULL AND created_at IS NULL)
    OR (left(server, 4) = 'own_' AND resource IS NOT NULL AND display_name IS NOT NULL
      AND created_at IS NOT NULL AND tools IS NOT NULL)
  );

CREATE UNIQUE INDEX mcp_servers_resource_idx ON mcp_servers (organization_id, resource)
  WHERE resource IS NOT NULL;
CREATE UNIQUE INDEX mcp_servers_display_name_idx ON mcp_servers (organization_id, lower(display_name))
  WHERE display_name IS NOT NULL;
CREATE INDEX mcp_grants_server_idx ON mcp_grants (organization_id, server);

CREATE TABLE mcp_call_logs (
  id uuid NOT NULL DEFAULT uuidv7(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  server text NOT NULL,
  own_server text GENERATED ALWAYS AS (CASE WHEN left(server, 4) = 'own_' THEN server END) STORED,
  tool text NOT NULL,
  response_code integer NOT NULL,
  user_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  client_name text NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, own_server) REFERENCES mcp_servers (organization_id, server) ON DELETE CASCADE
);

CREATE INDEX mcp_call_logs_own_server_idx ON mcp_call_logs (organization_id, own_server)
  WHERE own_server IS NOT NULL;
CREATE INDEX mcp_call_logs_retention_idx ON mcp_call_logs (organization_id, occurred_at);
CREATE INDEX mcp_call_logs_server_idx ON mcp_call_logs (organization_id, server, occurred_at DESC, id DESC);

ALTER TABLE mcp_call_logs OWNER TO crm_owner;
ALTER TABLE mcp_call_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mcp_call_logs TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, DELETE ON mcp_call_logs TO crm_app;
