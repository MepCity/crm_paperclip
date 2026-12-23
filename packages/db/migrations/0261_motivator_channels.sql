-- Motivator: channels that show measures, targets and games in turn on a big screen.
CREATE TABLE motivator_channels (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  -- [{"kind": "kpi", "id": "...", "unit": "month", "seconds": 15}]
  slides jsonb NOT NULL CHECK (jsonb_typeof(slides) = 'array'),
  -- Everybody in the organization, or the chosen users.
  everyone boolean NOT NULL DEFAULT false,
  viewers jsonb NOT NULL CHECK (jsonb_typeof(viewers) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Who saved it last. The channel shares no number this person may not see.
  updated_by text NOT NULL,
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX motivator_channels_name ON motivator_channels (organization_id, lower(name));

ALTER TABLE motivator_channels OWNER TO crm_owner;
ALTER TABLE motivator_channels ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON motivator_channels TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON motivator_channels TO crm_app;
