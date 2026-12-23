-- What each commit of the record store touched, so that another server process can load only that
-- instead of the whole organization (ADR 0020). Old rows go with later commits.
CREATE TABLE record_store_commits (
  organization_id uuid NOT NULL,
  -- The revision this commit produced.
  revision bigint NOT NULL,
  -- One entry per position in all three; NULL when the commit touched too much to be listed.
  kinds text[],
  modules text[],
  entry_keys text[],
  PRIMARY KEY (organization_id, revision),
  FOREIGN KEY (organization_id) REFERENCES record_store_heads (organization_id) ON DELETE CASCADE
);
ALTER TABLE record_store_commits OWNER TO crm_owner;
ALTER TABLE record_store_commits ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON record_store_commits TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, DELETE ON record_store_commits TO crm_app;

-- The process that made the last commit: it knows its own without loading them.
ALTER TABLE record_store_heads ADD COLUMN writer uuid;
