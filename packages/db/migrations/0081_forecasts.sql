-- One row per organization: how its forecasts are built. No row means forecasts are not set up.
CREATE TABLE forecast_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  model text NOT NULL CHECK (model IN ('top_down', 'bottom_up')),
  revenue_field text CHECK (revenue_field IN ('Amount', 'Expected_Revenue')),
  quantity boolean NOT NULL,
  -- Names given to the open categories, and the open category of every mapped deal stage.
  categories jsonb NOT NULL CHECK (jsonb_typeof(categories) = 'object'),
  stages jsonb NOT NULL CHECK (jsonb_typeof(stages) = 'object'),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (revenue_field IS NOT NULL OR quantity)
);

CREATE TABLE forecasts (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  -- Model and field stay as they were, so that an archived forecast still explains its numbers.
  model text NOT NULL CHECK (model IN ('top_down', 'bottom_up')),
  measure text NOT NULL CHECK (measure IN ('revenue', 'quantity')),
  revenue_field text CHECK (revenue_field IN ('Amount', 'Expected_Revenue')),
  unit text NOT NULL CHECK (unit IN ('period', 'quarter')),
  fiscal_year integer NOT NULL,
  number integer NOT NULL CHECK (number BETWEEN 1 AND 13),
  from_day date NOT NULL,
  to_day date NOT NULL,
  criteria jsonb,
  targets_locked boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  -- Set once the period is over, together with the numbers of that moment.
  frozen_at timestamptz,
  snapshot jsonb,
  snapshot_deals jsonb,
  PRIMARY KEY (organization_id, id),
  CHECK (from_day <= to_day),
  CHECK ((measure = 'revenue') = (revenue_field IS NOT NULL)),
  CHECK ((frozen_at IS NULL) = (snapshot IS NULL) AND (frozen_at IS NULL) = (snapshot_deals IS NULL))
);
CREATE UNIQUE INDEX forecasts_name ON forecasts
  (organization_id, measure, unit, fiscal_year, number, lower(name)) WHERE archived_at IS NULL;
CREATE INDEX forecasts_open ON forecasts (organization_id, to_day) WHERE frozen_at IS NULL;

CREATE TABLE forecast_targets (
  organization_id uuid NOT NULL,
  forecast_id uuid NOT NULL,
  -- "company", "role:<id>" or "user:<id>"
  node text NOT NULL CHECK (length(node) BETWEEN 1 AND 60),
  amount double precision CHECK (amount >= 0),
  -- Bottom-up: what the person asked for, and what became of it.
  proposed double precision CHECK (proposed >= 0),
  status text CHECK (status IN ('submitted', 'approved', 'rejected')),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, forecast_id, node),
  FOREIGN KEY (organization_id, forecast_id) REFERENCES forecasts(organization_id, id) ON DELETE CASCADE
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['forecast_settings', 'forecasts', 'forecast_targets'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
