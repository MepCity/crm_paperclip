-- Access to outside services that the code of functions uses (ADR 0035). `secret` is sealed by the
-- application with a key that is not in this database.
CREATE TABLE connections (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  api_name text NOT NULL CHECK (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,49}$'),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  kind text NOT NULL CHECK (kind IN ('none', 'api_key', 'basic', 'bearer')),
  -- The only host names a request may go to.
  hosts text[] NOT NULL CHECK (cardinality(hosts) BETWEEN 1 AND 10),
  -- Where a key goes and under which name; the user name of a basic sign-in.
  placement text CHECK (placement IN ('header', 'query')),
  key_name text,
  user_name text,
  secret text CHECK (secret IS NULL OR secret LIKE 'v1.%'),
  is_active boolean NOT NULL DEFAULT true,
  last_used_at timestamptz,
  -- HTTP status of the last answer; null when no answer came.
  last_status integer,
  revision integer NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK ((kind = 'none') = (secret IS NULL)),
  CHECK (kind <> 'api_key' OR (placement IS NOT NULL AND key_name IS NOT NULL)),
  CHECK (kind <> 'basic' OR user_name IS NOT NULL)
);
CREATE UNIQUE INDEX connections_api_name ON connections (organization_id, lower(api_name));

ALTER TABLE connections OWNER TO crm_owner;
ALTER TABLE connections ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON connections TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON connections TO crm_app;
