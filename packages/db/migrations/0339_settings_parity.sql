-- Signals that only this application has are off from now on. Organizations that exist keep hearing
-- of the ones that were on without a choice of their own. Nobody made this change by hand, so
-- `updated_by` names no person.
INSERT INTO signal_settings (organization_id, source, enabled, updated_by)
SELECT organizations.id, source, true, '00000000-0000-0000-0000-000000000000'
FROM organizations
CROSS JOIN unnest(ARRAY[
  'portal_added',
  'portal_changed',
  'appointment_booked',
  'appointment_rescheduled',
  'appointment_cancelled',
  'campaign_responded'
]) AS source
ON CONFLICT (organization_id, source) DO NOTHING;

-- The line of an export stays after its file is gone.
ALTER TABLE transfer_exports DROP CONSTRAINT transfer_exports_file_check;
ALTER TABLE transfer_exports ADD CONSTRAINT transfer_exports_file_check
  CHECK (file IN ('none', 'stored', 'expired', 'dropped', 'missing', 'erased'));

-- What PathFinder listens to. New organizations start with a draft; existing ones have none.
CREATE TABLE path_finders (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'inactive')),
  stages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(stages) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX path_finders_name ON path_finders (organization_id, lower(name));
ALTER TABLE path_finders OWNER TO crm_owner;
ALTER TABLE path_finders ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON path_finders TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON path_finders TO crm_app;
