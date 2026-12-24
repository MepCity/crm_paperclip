-- Mail merge (ADR 0052): the templates of ADR 0048 also hold letters for the records of any module,
-- and a merge fills one of them with many records.
ALTER TABLE inventory_templates
  ADD COLUMN use text NOT NULL DEFAULT 'document' CHECK (use IN ('document', 'merge'));
ALTER TABLE inventory_template_folders
  ADD COLUMN use text NOT NULL DEFAULT 'document' CHECK (use IN ('document', 'merge'));
DROP INDEX inventory_template_folders_name;
CREATE UNIQUE INDEX inventory_template_folders_name
  ON inventory_template_folders (organization_id, created_by, use, lower(name));

-- One run. Its file lies on the disk and goes with the row.
CREATE TABLE document_merges (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  created_by uuid NOT NULL,
  module text NOT NULL,
  template_id uuid NOT NULL,
  record_ids jsonb NOT NULL CHECK (jsonb_typeof(record_ids) = 'array'),
  -- One PDF of all records, or an archive with one PDF for each.
  output text NOT NULL CHECK (output IN ('pdf', 'zip')),
  -- Each document also becomes an attachment of its record.
  attach boolean NOT NULL,
  -- Records that have theirs: a run that starts again does not attach a second one.
  attached_ids jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ready', 'failed')),
  done_count integer NOT NULL DEFAULT 0,
  -- Records the person cannot see or may not hand out.
  skipped_count integer NOT NULL DEFAULT 0,
  file_name text,
  byte_size bigint,
  -- Why there is no file; the pages turn it into words.
  problem text CHECK (problem IN ('empty', 'too_large', 'not_allowed', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, created_by)
    REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX document_merges_expiry ON document_merges (organization_id, expires_at);
ALTER TABLE document_merges OWNER TO crm_owner;
ALTER TABLE document_merges ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_merges TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON document_merges TO crm_app;

-- The bell also says that a merge is done. Kinds that another migration added stay allowed.
DO $$
DECLARE rule text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT rule FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check';
  ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
  EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check '
    || replace(rule, 'ARRAY[', 'ARRAY[''document_merge''::text, ');
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check'))
    NOT LIKE '%document_merge%' THEN
    RAISE EXCEPTION 'The kinds of notifications could not be extended.';
  END IF;
END $$;
