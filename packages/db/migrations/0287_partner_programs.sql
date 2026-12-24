-- Partner programs, the companies in them and what was decided about each (ADR 0047).
CREATE TABLE partner_programs (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  kind text NOT NULL CHECK (kind IN ('flat', 'tiered')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  -- How long a requirement is counted, and the month its first period of a year starts with.
  cycle text NOT NULL CHECK (cycle IN ('month', 'quarter', 'half', 'year')),
  start_month integer NOT NULL DEFAULT 1 CHECK (start_month BETWEEN 1 AND 12),
  -- Periods in a row that may be missed before a lower tier is suggested.
  stay_cycles integer NOT NULL DEFAULT 1 CHECK (stay_cycles BETWEEN 1 AND 4),
  -- The lowest first; a program without tiers has exactly one, without a name.
  tiers jsonb NOT NULL CHECK (jsonb_typeof(tiers) = 'array'),
  benefits jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(benefits) = 'array'),
  -- One portal group for each tier instead of one for the program.
  portal_by_tier boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX partner_programs_name ON partner_programs (organization_id, lower(name));

-- A partner company is in one program at most.
CREATE TABLE partner_memberships (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  company_id text NOT NULL CHECK (length(company_id) BETWEEN 1 AND 64),
  program_id uuid NOT NULL,
  tier_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  -- The day the company came to its tier; earlier periods are not held against it.
  tier_since date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, company_id),
  FOREIGN KEY (organization_id, program_id) REFERENCES partner_programs (organization_id, id)
    ON DELETE CASCADE
);
CREATE INDEX partner_memberships_program ON partner_memberships (organization_id, program_id);

-- Names are kept as they were on the day of the decision.
CREATE TABLE partner_membership_events (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  program_id uuid NOT NULL,
  company_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN
    ('added', 'removed', 'activated', 'deactivated', 'raised', 'lowered', 'kept')),
  from_tier text NOT NULL DEFAULT '',
  to_tier text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  actor_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, program_id) REFERENCES partner_programs (organization_id, id)
    ON DELETE CASCADE
);
CREATE INDEX partner_membership_events_recent
  ON partner_membership_events (organization_id, program_id, at DESC, id DESC);

-- How registered deals are checked, who decides about them and what they become.
CREATE TABLE partner_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  registration jsonb NOT NULL CHECK (jsonb_typeof(registration) = 'object'),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['partner_programs', 'partner_memberships',
    'partner_membership_events', 'partner_settings'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_programs, partner_memberships, partner_settings
  TO crm_app;
GRANT SELECT, INSERT ON partner_membership_events TO crm_app;
