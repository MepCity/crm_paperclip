-- Which ways out of the application fields marked as health data may not take (ADR 0042). The
-- marks themselves are part of the fields.
CREATE TABLE compliance_health (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  -- Other applications of this product; there are none yet, so the switch is only kept.
  own_apps boolean NOT NULL DEFAULT false,
  third_party boolean NOT NULL DEFAULT false,
  api boolean NOT NULL DEFAULT false,
  export boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE compliance_health OWNER TO crm_owner;
ALTER TABLE compliance_health ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON compliance_health TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON compliance_health TO crm_app;
