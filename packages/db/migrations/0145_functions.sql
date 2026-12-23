-- Functions people write, their versions and what each run did (ADR 0032).
CREATE TABLE functions (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  api_name text NOT NULL CHECK (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,49}$'),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  category text NOT NULL CHECK (category IN ('standalone', 'automation', 'schedule', 'button')),
  code text NOT NULL DEFAULT '' CHECK (octet_length(code) <= 102400),
  arguments jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(arguments) = 'array'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  revision integer NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX functions_api_name ON functions (organization_id, lower(api_name));

CREATE TABLE function_versions (
  organization_id uuid NOT NULL,
  function_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  code text NOT NULL,
  arguments jsonb NOT NULL,
  restored_from integer,
  saved_by text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, function_id, version),
  FOREIGN KEY (organization_id, function_id) REFERENCES functions (organization_id, id) ON DELETE CASCADE
);

-- A row is made before its run begins and claimed once, so no run is made twice.
CREATE TABLE function_runs (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  function_id uuid NOT NULL,
  version integer,
  source text NOT NULL CHECK (source IN ('test', 'schedule', 'automation', 'button')),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed')),
  reason text CHECK (length(reason) BETWEEN 1 AND 50),
  message text CHECK (length(message) <= 4000),
  line integer,
  -- With whose rights it runs.
  user_id text NOT NULL,
  -- Values to start with, kept only until then; `arguments` is what the history shows.
  input jsonb,
  arguments jsonb NOT NULL DEFAULT '{}'::jsonb,
  log jsonb NOT NULL DEFAULT '[]'::jsonb,
  result jsonb,
  compute_ms integer,
  calls integer NOT NULL DEFAULT 0,
  writes integer NOT NULL DEFAULT 0,
  schedule_id uuid,
  due_at timestamptz,
  automation_run_id uuid,
  automation_step integer,
  record_module text,
  record_id text,
  -- The chain of rules and functions that led here (ADR 0013).
  root_id text,
  path jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(path) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, function_id) REFERENCES functions (organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX function_runs_due ON function_runs (organization_id, schedule_id, due_at)
  WHERE schedule_id IS NOT NULL;
CREATE UNIQUE INDEX function_runs_step
  ON function_runs (organization_id, automation_run_id, automation_step)
  WHERE automation_run_id IS NOT NULL;
CREATE INDEX function_runs_newest ON function_runs (organization_id, function_id, created_at DESC);
CREATE INDEX function_runs_open ON function_runs (organization_id, status)
  WHERE status IN ('queued', 'running');

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['functions', 'function_versions', 'function_runs'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
