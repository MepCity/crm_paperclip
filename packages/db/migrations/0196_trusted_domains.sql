-- Domains that code written by administrators may send requests to (docs/security/trusted-domain.md).
CREATE TABLE trusted_domains (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  -- A host name in lower case without scheme, port or path.
  domain text NOT NULL CHECK (length(domain) BETWEEN 1 AND 253 AND domain = lower(domain)),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, domain)
);

ALTER TABLE trusted_domains OWNER TO crm_owner;
ALTER TABLE trusted_domains ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON trusted_domains TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON trusted_domains TO crm_app;
