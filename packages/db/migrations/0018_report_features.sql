-- Report grouping, summaries, order, folder and delete; favourites and last views per user.
ALTER TABLE report_definitions DROP CONSTRAINT report_definitions_grouping_check;
ALTER TABLE report_definitions
  ADD CONSTRAINT report_definitions_grouping_check
    CHECK (grouping IS NULL OR jsonb_typeof(grouping) = 'array'),
  ADD COLUMN aggregates jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(aggregates) = 'array'),
  ADD COLUMN sort jsonb CHECK (sort IS NULL OR jsonb_typeof(sort) = 'object'),
  ADD COLUMN folder text NOT NULL DEFAULT '' CHECK (length(folder) <= 100),
  ADD COLUMN deleted_at timestamptz;
-- A deleted report no longer blocks its name.
DROP INDEX report_definitions_name;
CREATE UNIQUE INDEX report_definitions_name
  ON report_definitions (organization_id, module, lower(name)) WHERE deleted_at IS NULL;

-- `report_id` is text because ready-made reports have fixed names instead of rows.
CREATE TABLE report_user_state (
  organization_id uuid NOT NULL,
  user_id text NOT NULL,
  report_id text NOT NULL CHECK (length(report_id) BETWEEN 1 AND 100),
  favorite boolean NOT NULL DEFAULT false,
  viewed_at timestamptz,
  PRIMARY KEY (organization_id, user_id, report_id)
);
ALTER TABLE report_user_state OWNER TO crm_owner;
ALTER TABLE report_user_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON report_user_state TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE ON report_user_state TO crm_app;
