-- The chart above a report. It is kept apart from the definition, so that ready-made reports can
-- have one too and a new chart does not count as an edit of the report.
CREATE TABLE report_charts (
  organization_id uuid NOT NULL,
  report_id text NOT NULL CHECK (length(report_id) BETWEEN 1 AND 100),
  chart jsonb NOT NULL CHECK (jsonb_typeof(chart) = 'object'),
  updated_by text NOT NULL CHECK (length(updated_by) BETWEEN 1 AND 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, report_id)
);

ALTER TABLE report_charts OWNER TO crm_owner;
ALTER TABLE report_charts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON report_charts TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON report_charts TO crm_app;
