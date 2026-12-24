-- What calls of AI clients made something, so that a repeated call finds it (ADR 0062). Hashes and
-- the id of a record; rows are kept for a day.
CREATE TABLE IF NOT EXISTS mcp_request_keys (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- of the person and the key they sent
  request_hash text NOT NULL CHECK (length(request_hash) = 64),
  -- of the module and the values of one record, with its number among equal ones
  content_hash text NOT NULL CHECK (length(content_hash) = 64),
  record_id text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, request_hash, content_hash)
);
CREATE INDEX IF NOT EXISTS mcp_request_keys_age_idx ON mcp_request_keys (organization_id, created_at);

ALTER TABLE mcp_request_keys OWNER TO crm_owner;
ALTER TABLE mcp_request_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON mcp_request_keys;
CREATE POLICY tenant_isolation ON mcp_request_keys TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON mcp_request_keys TO crm_app;

-- Until now they lay among the records for good, where every new record had to pass them.
DELETE FROM record_store_entries WHERE kind = 'idempotency' AND entry_key LIKE 'mcp-%';
