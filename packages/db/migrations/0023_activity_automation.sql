-- One row per delivered activity reminder; the key makes a replayed job deliver nothing twice.
CREATE TABLE activity_reminders (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  record_module text NOT NULL CHECK (record_module IN ('Tasks', 'Events', 'Calls')),
  record_id text NOT NULL,
  slot text NOT NULL,
  due_at timestamptz NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('delivered', 'skipped', 'failed')),
  email_outcome text CHECK (email_outcome IN ('queued', 'not_sent')),
  reason text,
  executed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX activity_reminders_once_idx
  ON activity_reminders (organization_id, record_module, record_id, slot, due_at);

-- A repeating task or meeting. `template` holds the fields the next occurrence starts from.
CREATE TABLE activity_series (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  record_module text NOT NULL CHECK (record_module IN ('Tasks', 'Events')),
  rule text NOT NULL,
  -- Wall-clock start of the first occurrence in the organization's time zone.
  starts_at_wall text NOT NULL,
  template jsonb NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);

CREATE TABLE activity_occurrences (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  series_id uuid NOT NULL,
  record_module text NOT NULL CHECK (record_module IN ('Tasks', 'Events')),
  occurs_at_wall text NOT NULL,
  record_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, series_id) REFERENCES activity_series(organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX activity_occurrences_wall_idx
  ON activity_occurrences (organization_id, series_id, occurs_at_wall);
CREATE UNIQUE INDEX activity_occurrences_record_idx
  ON activity_occurrences (organization_id, record_module, record_id);

ALTER TABLE activity_reminders OWNER TO crm_owner;
ALTER TABLE activity_series OWNER TO crm_owner;
ALTER TABLE activity_occurrences OWNER TO crm_owner;
ALTER TABLE activity_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_occurrences ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON activity_reminders TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON activity_series TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON activity_occurrences TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON activity_reminders, activity_series, activity_occurrences TO crm_app;
