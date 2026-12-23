-- Imports and exports of the last seven days (ADR 0005 §3, ADR 0020). A job is stored before it
-- starts; `busy_until` is moved on while its process works, so a job that a crash cut off can be
-- told from one that is running. People are stored by id only: names are looked up when shown.
CREATE TABLE transfer_imports (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  file_name text NOT NULL CHECK (length(file_name) <= 500),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL,
  added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  busy_until timestamptz,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'completed_with_errors', 'failed', 'undone')),
  code text CHECK (code IN ('interrupted', 'stopped')),
  -- Written just before the records are; it counts once `settled`.
  result text CHECK (result IN ('completed', 'completed_with_errors', 'failed')),
  settled boolean NOT NULL DEFAULT false,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(counts) = 'object'),
  -- Row numbers, field names and codes; never a value of the file.
  results jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(results) = 'array'),
  -- What Undo deletes.
  created_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(created_ids) = 'array'),
  undoable boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id, id),
  CHECK (NOT settled OR result IS NOT NULL)
);
CREATE INDEX transfer_imports_newest ON transfer_imports (organization_id, created_at DESC);

-- The files lie on disk; only their size and state are stored here.
CREATE TABLE transfer_exports (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  file_name text NOT NULL CHECK (length(file_name) <= 500),
  scope jsonb NOT NULL CHECK (scope ->> 'kind' IN ('selected', 'view')),
  -- The request itself, so that it can be repeated.
  request jsonb NOT NULL CHECK (jsonb_typeof(request) = 'object'),
  columns jsonb NOT NULL CHECK (jsonb_typeof(columns) = 'array'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL,
  added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  busy_until timestamptz,
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  code text CHECK (code IN ('export_too_large', 'erased', 'interrupted', 'stopped')),
  row_count integer NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  file text NOT NULL DEFAULT 'none'
    CHECK (file IN ('none', 'stored', 'dropped', 'missing', 'erased')),
  file_bytes bigint NOT NULL DEFAULT 0 CHECK (file_bytes >= 0),
  PRIMARY KEY (organization_id, id),
  CHECK (file = 'none' OR finished_at IS NOT NULL)
);
CREATE INDEX transfer_exports_newest ON transfer_exports (organization_id, created_at DESC);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['transfer_imports', 'transfer_exports'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
