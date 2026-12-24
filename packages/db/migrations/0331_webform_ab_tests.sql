-- A/B tests of web forms (ADR 0060): the published form against variants of it.
CREATE TABLE webform_ab_tests (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  form_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'running', 'paused', 'completed', 'launched')),
  -- How many of all visitors of the form take part.
  sample_percent integer NOT NULL DEFAULT 100 CHECK (sample_percent BETWEEN 1 AND 100),
  -- First day in the zone of the organization; null starts at once.
  start_on date,
  -- When it ends: after a time, on a day, or with a number of visitors.
  ending jsonb NOT NULL,
  auto_launch boolean NOT NULL DEFAULT false,
  min_conversion integer CHECK (min_conversion BETWEEN 1 AND 100),
  notify boolean NOT NULL DEFAULT true,
  -- Keys the hashes below; without it nobody can tell a visitor again.
  secret text NOT NULL,
  start_at timestamptz,
  started_at timestamptz,
  started_by uuid,
  end_at timestamptz,
  ended_at timestamptz,
  end_reason text CHECK (end_reason IN ('time', 'visitors', 'stopped')),
  -- The form went inactive during the test: it goes on by itself with the form.
  paused_by_form boolean NOT NULL DEFAULT false,
  -- Set once the numbers are final and the marks of the visitors are gone.
  decided_at timestamptz,
  winner_id uuid,
  launched_id uuid,
  launched_at timestamptz,
  -- Why a planned start or the publication by itself did not happen, as a code.
  problem text CHECK (problem IN ('start', 'missed', 'launch', 'below_minimum')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, form_id) REFERENCES webforms (organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX webform_ab_tests_name ON webform_ab_tests (organization_id, lower(name));
CREATE UNIQUE INDEX webform_ab_tests_one_open ON webform_ab_tests (organization_id, form_id)
  WHERE status IN ('scheduled', 'running', 'paused');
CREATE INDEX webform_ab_tests_undecided ON webform_ab_tests (organization_id, form_id)
  WHERE status IN ('scheduled', 'running', 'paused') OR (status = 'completed' AND decided_at IS NULL);

CREATE TABLE webform_ab_variants (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  test_id uuid NOT NULL,
  -- 0 is the original; it has no fields of its own, they are those of the form.
  position integer NOT NULL CHECK (position BETWEEN 0 AND 10),
  name text NOT NULL,
  share integer NOT NULL CHECK (share BETWEEN 0 AND 100),
  fields jsonb NOT NULL DEFAULT '[]',
  button_label text NOT NULL DEFAULT '',
  style jsonb NOT NULL DEFAULT '{}',
  -- What visitors get, frozen at the start.
  version_id uuid,
  -- Final numbers; while the test runs they are counted from the marks.
  visitors integer NOT NULL DEFAULT 0,
  started integer NOT NULL DEFAULT 0,
  submissions integer NOT NULL DEFAULT 0,
  complete integer NOT NULL DEFAULT 0,
  -- How many submissions filled each field.
  filled jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, test_id, position),
  FOREIGN KEY (organization_id, test_id)
    REFERENCES webform_ab_tests (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, version_id)
    REFERENCES webform_versions (organization_id, id) ON DELETE SET NULL (version_id)
);

-- One row for each counted visitor, only until the numbers are final. `mark` is a keyed hash: no
-- address, no browser and nothing that was typed is kept, `filled` holds names of fields.
CREATE TABLE webform_ab_visitors (
  organization_id uuid NOT NULL,
  test_id uuid NOT NULL,
  mark text NOT NULL,
  variant_id uuid NOT NULL,
  started boolean NOT NULL DEFAULT false,
  submitted boolean NOT NULL DEFAULT false,
  complete boolean NOT NULL DEFAULT false,
  filled jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY (organization_id, test_id, mark),
  FOREIGN KEY (organization_id, test_id)
    REFERENCES webform_ab_tests (organization_id, id) ON DELETE CASCADE
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['webform_ab_tests', 'webform_ab_variants', 'webform_ab_visitors'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;

-- The version of a form that a variant shows; it is never the published one.
DO $$
DECLARE rule text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT rule FROM pg_constraint
    WHERE conrelid = 'webform_versions'::regclass AND conname = 'webform_versions_state_check';
  ALTER TABLE webform_versions DROP CONSTRAINT webform_versions_state_check;
  EXECUTE 'ALTER TABLE webform_versions ADD CONSTRAINT webform_versions_state_check '
    || replace(rule, 'ARRAY[', 'ARRAY[''variant''::text, ');
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint
    WHERE conrelid = 'webform_versions'::regclass AND conname = 'webform_versions_state_check'))
    NOT LIKE '%variant%' THEN
    RAISE EXCEPTION 'The states of form versions could not be extended.';
  END IF;
END $$;
