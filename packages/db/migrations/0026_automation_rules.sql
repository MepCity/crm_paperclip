-- Workflow rules, assignment rules and the log of everything they did (ADR 0013).
CREATE TABLE workflow_rules (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  active boolean NOT NULL DEFAULT true,
  position integer NOT NULL,
  trigger jsonb NOT NULL CHECK (jsonb_typeof(trigger) = 'object'),
  branches jsonb NOT NULL CHECK (jsonb_typeof(branches) = 'array'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX workflow_rules_name ON workflow_rules (organization_id, module, lower(name));

CREATE TABLE assignment_rules (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 255),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  active boolean NOT NULL DEFAULT true,
  entries jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(entries) = 'array'),
  default_owner text,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX assignment_rules_name ON assignment_rules (organization_id, module, lower(name));
-- Drafts saved before rules could run keep their id, so web forms that name them still do.
INSERT INTO assignment_rules (organization_id, id, module, name, description, active, created_by, updated_by)
  SELECT organization_id, id, module, name, description, false, '', '' FROM assignment_shells;

-- Whose turn it is in one entry; the row lock makes the round robin fair between requests.
CREATE TABLE assignment_turns (
  organization_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  entry_id text NOT NULL,
  last_user_id text,
  PRIMARY KEY (organization_id, rule_id, entry_id),
  FOREIGN KEY (organization_id, rule_id) REFERENCES assignment_rules (organization_id, id) ON DELETE CASCADE
);

-- One row per rule and event: the unique key is what makes a rule run once per change.
CREATE TABLE automation_runs (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  event_key text NOT NULL,
  rule_id uuid NOT NULL,
  rule_name text NOT NULL,
  module text NOT NULL,
  record_id text NOT NULL,
  record_label text NOT NULL DEFAULT '',
  trigger text NOT NULL,
  branch integer NOT NULL,
  status text NOT NULL CHECK (status IN ('scheduled', 'pending', 'done', 'failed', 'not_sent', 'skipped')),
  reason text,
  actions jsonb NOT NULL CHECK (jsonb_typeof(actions) = 'array'),
  -- The record as it was; only for deletes, where nothing is left to read.
  snapshot jsonb,
  scheduled_id text,
  due_at timestamptz,
  actor_user_id text NOT NULL,
  root_id uuid NOT NULL,
  path jsonb NOT NULL DEFAULT '[]'::jsonb,
  claimed_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, event_key, rule_id),
  FOREIGN KEY (organization_id, rule_id) REFERENCES workflow_rules (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX automation_runs_rule ON automation_runs (organization_id, rule_id, created_at DESC);
CREATE INDEX automation_runs_record ON automation_runs (organization_id, module, record_id);
CREATE INDEX automation_runs_root ON automation_runs (organization_id, root_id);
CREATE INDEX automation_runs_open ON automation_runs (organization_id, status)
  WHERE status IN ('pending', 'scheduled');

-- Calls to other systems stay off until an administrator turns them on.
CREATE TABLE automation_settings (
  organization_id uuid PRIMARY KEY,
  webhooks_enabled boolean NOT NULL DEFAULT false,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'mention', 'post_comment', 'post_like', 'followed_update', 'approval_assigned',
  'approval_decided', 'review_assigned', 'review_decided', 'webform_submission', 'workflow_rule',
  'journey_notification', 'activity_reminder'
));

ALTER TABLE workflow_rules OWNER TO crm_owner;
ALTER TABLE assignment_rules OWNER TO crm_owner;
ALTER TABLE assignment_turns OWNER TO crm_owner;
ALTER TABLE automation_runs OWNER TO crm_owner;
ALTER TABLE automation_settings OWNER TO crm_owner;
ALTER TABLE workflow_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workflow_rules TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON assignment_rules TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON assignment_turns TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON automation_runs TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON automation_settings TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON workflow_rules, assignment_rules, assignment_turns TO crm_app;
GRANT SELECT, INSERT, UPDATE ON automation_runs, automation_settings TO crm_app;
