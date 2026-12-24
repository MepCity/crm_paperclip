-- The analysis of functions counts calls by the category the function had when it was called.
-- For the calls made so far only the present one is known.
ALTER TABLE function_runs ADD COLUMN category text
  CHECK (category IN ('standalone', 'automation', 'schedule', 'button'));
UPDATE function_runs r SET category = f.category FROM functions f
  WHERE f.organization_id = r.organization_id AND f.id = r.function_id;
ALTER TABLE function_runs ALTER COLUMN category SET NOT NULL;
CREATE INDEX function_runs_time ON function_runs (organization_id, created_at);

-- Runs go with their function; that they were made is still counted, as long as other runs are.
CREATE TABLE deleted_function_runs (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL,
  category text NOT NULL,
  source text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX deleted_function_runs_time ON deleted_function_runs (organization_id, created_at);
ALTER TABLE deleted_function_runs OWNER TO crm_owner;
ALTER TABLE deleted_function_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON deleted_function_runs TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, DELETE ON deleted_function_runs TO crm_app;
