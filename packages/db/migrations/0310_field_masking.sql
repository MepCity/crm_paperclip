-- Which fields show a mask instead of their value, who may lift it, and what leaves the application
-- in their place (ADR 0053). One row per organization; without it nothing is masked.
CREATE TABLE field_masking (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  -- {"Leads": {"Phone": {"type": "phone", "style": "first", "count": 6, "profiles": ["…"]}}}
  fields jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(fields) = 'object'),
  -- {"thirdParty": "permission", "api": "permission", "export": "permission"}
  exits jsonb NOT NULL CHECK (jsonb_typeof(exits) = 'object'),
  templates boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE field_masking OWNER TO crm_owner;
ALTER TABLE field_masking ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON field_masking TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON field_masking TO crm_app;

-- The settings are part of every access snapshot. A change raises the access version in the same
-- transaction, so no snapshot built before it is used after it.
CREATE FUNCTION public.raise_access_version_for_masking() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO public.access_versions (organization_id, version)
    VALUES (NEW.organization_id, 1)
  ON CONFLICT (organization_id) DO UPDATE SET version = public.access_versions.version + 1;
  RETURN NULL;
END $$;
ALTER FUNCTION public.raise_access_version_for_masking() OWNER TO crm_owner;
CREATE TRIGGER field_masking_written AFTER INSERT OR UPDATE ON field_masking
  FOR EACH ROW EXECUTE FUNCTION public.raise_access_version_for_masking();
