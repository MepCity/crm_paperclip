-- The reasons a reviewer can choose from are a list the administrator keeps. Without a row the
-- three ready ones hold. A decision keeps the names its reasons had; null: they were ready names.
CREATE TABLE review_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  reject_reasons jsonb NOT NULL CHECK (jsonb_typeof(reject_reasons) = 'array'),
  revision integer NOT NULL DEFAULT 1
);
ALTER TABLE review_settings OWNER TO crm_owner;
ALTER TABLE review_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON review_settings TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON review_settings TO crm_app;

ALTER TABLE approval_actions
  DROP CONSTRAINT approval_actions_reject_reasons_check,
  ADD COLUMN reject_reason_names jsonb CHECK (jsonb_typeof(reject_reason_names) = 'object');
