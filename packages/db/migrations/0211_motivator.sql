-- Motivator: measures, targets, teams and games (see the ADR on compliance and Motivator).
CREATE TABLE motivator_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE motivator_kpis (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  -- The field that says on which day a record counts, and the one that says for whom.
  time_field text NOT NULL CHECK (length(time_field) BETWEEN 1 AND 100),
  recipient text NOT NULL CHECK (length(recipient) BETWEEN 1 AND 100),
  criteria jsonb,
  -- {"kind": "fixed", "value": 5} or {"kind": "field", "field": "Amount"}
  points jsonb NOT NULL CHECK (jsonb_typeof(points) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX motivator_kpis_name ON motivator_kpis (organization_id, lower(name));

CREATE TABLE motivator_targets (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  kpi_id uuid NOT NULL,
  unit text NOT NULL CHECK (unit IN ('day', 'week', 'month', 'year')),
  badge text NOT NULL CHECK (length(badge) BETWEEN 1 AND 30),
  -- [{"node": "user:<id>", "amount": 10}]
  entries jsonb NOT NULL CHECK (jsonb_typeof(entries) = 'array'),
  -- First day of the first period whose result has not been kept yet.
  next_from date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, kpi_id) REFERENCES motivator_kpis (organization_id, id)
    ON DELETE CASCADE
);
CREATE UNIQUE INDEX motivator_targets_name ON motivator_targets (organization_id, lower(name));
CREATE INDEX motivator_targets_kpi ON motivator_targets (organization_id, kpi_id);

CREATE TABLE motivator_teams (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  lead_id text,
  members jsonb NOT NULL CHECK (jsonb_typeof(members) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX motivator_teams_name ON motivator_teams (organization_id, lower(name));

CREATE TABLE motivator_games (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  kind text NOT NULL CHECK (kind IN ('users', 'teams')),
  kpis jsonb NOT NULL CHECK (jsonb_typeof(kpis) = 'array'),
  participants jsonb NOT NULL CHECK (jsonb_typeof(participants) = 'array'),
  viewers jsonb NOT NULL CHECK (jsonb_typeof(viewers) = 'array'),
  from_day date NOT NULL,
  to_day date NOT NULL,
  repeat_unit text CHECK (repeat_unit IN ('day', 'week', 'month')),
  rounds integer NOT NULL DEFAULT 1 CHECK (rounds BETWEEN 1 AND 60),
  -- Set when somebody ended the game early; that day is the last one that counts.
  ended_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  PRIMARY KEY (organization_id, id),
  CHECK (to_day >= from_day),
  CHECK (rounds = 1 OR repeat_unit IS NOT NULL)
);

-- What a round of a game or a period of a target came to, kept at the moment it was over. It
-- outlives its target, so a badge that was earned stays.
CREATE TABLE motivator_results (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  kind text NOT NULL CHECK (kind IN ('game', 'target')),
  source_id uuid NOT NULL,
  from_day date NOT NULL,
  to_day date NOT NULL,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  kept_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, source_id, from_day)
);
CREATE INDEX motivator_results_recent ON motivator_results (organization_id, to_day DESC, id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['motivator_settings', 'motivator_kpis', 'motivator_targets',
    'motivator_teams', 'motivator_games', 'motivator_results'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
