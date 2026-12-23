-- Circuits (ADR 0038): a drawn flow of states that starts functions and other circuits in order.
-- `draft` is what is being edited, `published` what runs.
CREATE TABLE circuits (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  active boolean NOT NULL DEFAULT false,
  draft jsonb,
  published jsonb,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  -- Whoever published it last: runs that nobody starts by hand have this person's rights.
  owner_id text,
  published_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK (draft IS NOT NULL OR published IS NOT NULL),
  CHECK (NOT active OR published IS NOT NULL),
  CHECK (published IS NULL OR owner_id IS NOT NULL)
);
CREATE UNIQUE INDEX circuits_name ON circuits (organization_id, lower(name));

-- One run keeps the definition it began with, so publishing never changes what is under way.
CREATE TABLE circuit_runs (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  circuit_id uuid NOT NULL,
  -- Null for a test of a definition that was not published.
  version integer,
  definition jsonb NOT NULL,
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 120),
  source text NOT NULL CHECK (source IN ('test', 'manual', 'automation', 'circuit')),
  -- With whose rights it runs.
  user_id text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed', 'stopped')),
  reason text CHECK (length(reason) BETWEEN 1 AND 50),
  message text CHECK (length(message) <= 4000),
  input jsonb NOT NULL,
  output jsonb,
  -- Steps made so far, and how many the run may make before it is stopped as endless.
  steps integer NOT NULL DEFAULT 0,
  allowed integer NOT NULL,
  -- The step of another run that waits for this one.
  parent_step_id uuid,
  automation_run_id uuid,
  automation_step integer,
  -- The chain of rules, functions and circuits that led here (ADR 0013).
  root_id text,
  path jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(path) = 'array'),
  stopped_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, circuit_id) REFERENCES circuits (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX circuit_runs_newest ON circuit_runs (organization_id, created_at DESC);
CREATE INDEX circuit_runs_circuit ON circuit_runs (organization_id, circuit_id, created_at DESC);
CREATE INDEX circuit_runs_open ON circuit_runs (organization_id) WHERE status = 'running';
CREATE UNIQUE INDEX circuit_runs_step
  ON circuit_runs (organization_id, automation_run_id, automation_step)
  WHERE automation_run_id IS NOT NULL;
CREATE UNIQUE INDEX circuit_runs_parent
  ON circuit_runs (organization_id, parent_step_id) WHERE parent_step_id IS NOT NULL;

-- One row for every attempt at a state: the queue of a run and its log at the same time.
CREATE TABLE circuit_steps (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  run_id uuid NOT NULL,
  number integer NOT NULL,
  -- The parallel or batch step this one belongs to, and which of its paths.
  parent_id uuid,
  item integer,
  state_id text NOT NULL,
  attempt integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready', 'waiting', 'done', 'failed', 'stopped')),
  -- True once a failure was dealt with, by another attempt or by a way out.
  settled boolean NOT NULL DEFAULT false,
  input jsonb NOT NULL,
  output jsonb,
  -- Paths of a parallel or batch step: how many there are, were begun, and what they gave.
  progress jsonb,
  next_state text,
  reason text CHECK (length(reason) BETWEEN 1 AND 50),
  message text CHECK (length(message) <= 4000),
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, run_id, number),
  FOREIGN KEY (organization_id, run_id) REFERENCES circuit_runs (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX circuit_steps_open ON circuit_steps (organization_id, run_id)
  WHERE status IN ('ready', 'waiting');
CREATE INDEX circuit_steps_parent ON circuit_steps (organization_id, parent_id)
  WHERE parent_id IS NOT NULL;

-- A step starts a function once, however often its job is delivered.
ALTER TABLE function_runs ADD COLUMN circuit_step_id uuid;
CREATE UNIQUE INDEX function_runs_circuit_step
  ON function_runs (organization_id, circuit_step_id) WHERE circuit_step_id IS NOT NULL;
ALTER TABLE function_runs DROP CONSTRAINT function_runs_source_check;
ALTER TABLE function_runs ADD CONSTRAINT function_runs_source_check
  CHECK (source IN ('test', 'schedule', 'automation', 'button', 'circuit'));

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['circuits', 'circuit_runs', 'circuit_steps'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
