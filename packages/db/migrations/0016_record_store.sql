-- Durable copy of the in-memory record engine (ADR 0020). One row per state entry; the
-- engine loads an organization once and writes every committed change through.
CREATE TABLE record_store_heads (
  organization_id uuid NOT NULL,
  -- Fencing token: a writer that does not hold the current revision must reload first.
  revision bigint NOT NULL CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id)
);
CREATE TABLE record_store_entries (
  organization_id uuid NOT NULL,
  kind text NOT NULL CHECK (length(kind) BETWEEN 1 AND 50),
  -- Empty for organization-wide entries (history, recycle-bin manifests).
  module text NOT NULL CHECK (length(module) <= 100),
  entry_key text NOT NULL CHECK (length(entry_key) BETWEEN 1 AND 500),
  data jsonb NOT NULL,
  -- Insertion order, kept by later updates: the engine's collections are ordered.
  created_revision bigint NOT NULL,
  created_ordinal integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, kind, module, entry_key),
  FOREIGN KEY (organization_id) REFERENCES record_store_heads (organization_id)
);
ALTER TABLE record_store_heads OWNER TO crm_owner;
ALTER TABLE record_store_entries OWNER TO crm_owner;
ALTER TABLE record_store_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_store_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON record_store_heads TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON record_store_entries TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE ON record_store_heads TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON record_store_entries TO crm_app;
