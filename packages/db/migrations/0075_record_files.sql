-- Files that image and file fields of records hold. The records name them by id, so a row is
-- kept as long as a record in use or in the recycle bin does (see core `attachments/record-files.ts`).
CREATE TABLE record_files (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  blob_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Null while a record holds the file; a new upload is not in use yet.
  unused_since timestamptz DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, blob_id) REFERENCES content_blobs (organization_id, id)
);
CREATE INDEX record_files_blob_idx ON record_files (organization_id, blob_id);

ALTER TABLE record_files OWNER TO crm_owner;
ALTER TABLE record_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON record_files TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON record_files TO crm_app;
