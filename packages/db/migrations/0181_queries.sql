-- Read-only questions over the records, written by administrators (ADR 0035). The text is data: the
-- application parses it and answers it from the record engine, never from this database.
CREATE TABLE queries (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  api_name text NOT NULL CHECK (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,49}$'),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
  revision integer NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX queries_api_name ON queries (organization_id, lower(api_name));

ALTER TABLE queries OWNER TO crm_owner;
ALTER TABLE queries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON queries TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON queries TO crm_app;
