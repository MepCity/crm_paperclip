-- Copy customization between two organizations of this installation (ADR 0043). A row belongs to the
-- organization that receives. The package holds marks in place of secrets and no person of the
-- source, and is dropped once the copy is finished, refused or over.
CREATE TABLE configuration_transfers (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'offered', 'done', 'cancelled')),
  -- SHA-256 of the key; the key itself is shown once and kept nowhere.
  key_hash text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  source_id uuid,
  source_name text,
  sent_by uuid,
  sent_at timestamptz,
  salt text,
  package jsonb CHECK (package IS NULL OR status = 'offered'),
  finished_by uuid,
  finished_at timestamptz,
  -- Numbers and names only.
  result jsonb,
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX configuration_transfers_key ON configuration_transfers (key_hash);
CREATE UNIQUE INDEX configuration_transfers_open ON configuration_transfers (organization_id)
  WHERE status IN ('waiting', 'offered');
CREATE INDEX configuration_transfers_source ON configuration_transfers (source_id)
  WHERE source_id IS NOT NULL;

ALTER TABLE configuration_transfers OWNER TO crm_owner;
ALTER TABLE configuration_transfers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON configuration_transfers TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON configuration_transfers TO crm_app;
