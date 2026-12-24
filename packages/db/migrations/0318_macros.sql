-- Actions kept under one name that a person runs on records by hand (ADR 0055).
CREATE TABLE macros (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  -- One e-mail, three field updates and three tasks at most, in the order they are done.
  actions jsonb NOT NULL CHECK (jsonb_typeof(actions) = 'array'),
  visibility text NOT NULL CHECK (visibility IN ('private', 'shared', 'public')),
  -- Stays when that person leaves: others may still run it, with their own rights alone.
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  modified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX macros_module_idx ON macros (organization_id, module);

CREATE TABLE macro_shares (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  macro_id uuid NOT NULL,
  user_id uuid,
  role_id uuid,
  group_id uuid,
  PRIMARY KEY (organization_id, id),
  CHECK (num_nonnulls(user_id, role_id, group_id) = 1),
  FOREIGN KEY (organization_id, macro_id) REFERENCES macros (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, role_id) REFERENCES access_roles (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, group_id) REFERENCES access_groups (organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX macro_shares_one ON macro_shares
  (organization_id, macro_id, coalesce(user_id, role_id, group_id));

CREATE TABLE macro_runs (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  -- Null once the macro was deleted. The run goes on with the actions it started with.
  macro_id uuid,
  macro_name text NOT NULL,
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  actions jsonb NOT NULL CHECK (jsonb_typeof(actions) = 'array'),
  run_by uuid NOT NULL,
  -- Who made the macro and lends the tools the runner's profile lacks.
  lent_by uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'running', 'done', 'stopped')),
  -- Why it stopped, as a code.
  stop_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, macro_id)
    REFERENCES macros (organization_id, id) ON DELETE SET NULL (macro_id)
);
CREATE INDEX macro_runs_person_idx ON macro_runs (organization_id, run_by, created_at DESC);
CREATE INDEX macro_runs_macro_idx ON macro_runs (organization_id, macro_id);
CREATE INDEX macro_runs_open_idx ON macro_runs (organization_id, created_at)
  WHERE status IN ('queued', 'running');

CREATE TABLE macro_run_records (
  organization_id uuid NOT NULL,
  run_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  -- Null once the person was erased.
  record_id text CHECK (length(record_id) BETWEEN 1 AND 256),
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'settled')),
  -- By the place of the action: {"0": {"state": "done"}, "1": {"state": "refused", "reason": "locked"}}
  results jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(results) = 'object'),
  -- The message in the outbox; what became of it is read there.
  outbox_id text,
  PRIMARY KEY (organization_id, run_id, position),
  FOREIGN KEY (organization_id, run_id) REFERENCES macro_runs (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX macro_run_records_record_idx ON macro_run_records (organization_id, record_id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['macros', 'macro_shares', 'macro_runs', 'macro_run_records'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
