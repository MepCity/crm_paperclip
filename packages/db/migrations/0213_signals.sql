-- Signals: what customers did, told to the owner of the record (ADR 0039). A signal is stored once
-- in `signals`; who hears of it is a row of `notifications`, the one list behind the bell.

-- Signals an administrator made; the REST API and functions raise them by their namespace.
CREATE TABLE signal_definitions (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
  service text NOT NULL CHECK (length(service) BETWEEN 1 AND 100),
  namespace text NOT NULL CHECK (namespace ~ '^[a-z0-9_]{1,60}\.[a-z0-9_]{1,60}$'),
  -- A small picture as a data URL; its kind is checked by its first bytes.
  icon text CHECK (length(icon) <= 70000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX signal_definitions_namespace ON signal_definitions (organization_id, namespace);

-- What differs from the defaults of the application; `source` is a built-in signal or `custom:<id>`.
CREATE TABLE signal_settings (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  source text NOT NULL CHECK (length(source) BETWEEN 1 AND 60),
  enabled boolean NOT NULL,
  -- People, roles and groups who hear of it besides the owner of the record.
  also_notify jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(also_notify) = 'array'),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, source)
);

-- Signals a person does not want to hear of.
CREATE TABLE signal_preferences (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  muted text[] NOT NULL DEFAULT '{}' CHECK (cardinality(muted) <= 200),
  PRIMARY KEY (organization_id, user_id),
  FOREIGN KEY (organization_id, user_id)
    REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);

CREATE TABLE signals (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  source text NOT NULL,
  definition_id uuid,
  -- The same event stores nothing a second time, whoever repeats it.
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 300),
  -- The record it is about, and the one it comes from, such as the missed call.
  record_module text NOT NULL,
  record_id text NOT NULL,
  cause_module text,
  cause_id text,
  -- `Module.Field` of every value the signal gives away; whoever may not see one sees no signal.
  fields text[] NOT NULL DEFAULT '{}',
  actor_user_id uuid,
  subject text NOT NULL DEFAULT '' CHECK (length(subject) <= 100),
  message text NOT NULL DEFAULT '' CHECK (length(message) <= 1000),
  actions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(actions) = 'array'),
  raised_at timestamptz NOT NULL DEFAULT now(),
  -- Null until the notifications are written.
  delivered_at timestamptz,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, dedupe_key),
  FOREIGN KEY (organization_id, definition_id)
    REFERENCES signal_definitions (organization_id, id) ON DELETE CASCADE,
  CHECK ((cause_module IS NULL) = (cause_id IS NULL)),
  CHECK ((definition_id IS NOT NULL) = (source LIKE 'custom:%'))
);
CREATE INDEX signals_record ON signals (organization_id, record_module, record_id, id DESC);
CREATE INDEX signals_waiting ON signals (organization_id, id) WHERE delivered_at IS NULL;
CREATE INDEX signals_age ON signals (organization_id, raised_at);

ALTER TABLE notifications ADD COLUMN signal_id uuid;
ALTER TABLE notifications ADD CONSTRAINT notifications_signal_fkey
  FOREIGN KEY (organization_id, signal_id) REFERENCES signals (organization_id, id) ON DELETE CASCADE;
CREATE UNIQUE INDEX notifications_signal_once
  ON notifications (organization_id, signal_id, recipient_user_id);
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'mention', 'post_comment', 'post_like', 'followed_update', 'approval_assigned',
  'approval_decided', 'review_assigned', 'review_decided', 'webform_submission', 'workflow_rule',
  'journey_notification', 'activity_reminder', 'data_backup', 'signal'
));
ALTER TABLE notifications ADD CONSTRAINT notifications_signal_check
  CHECK ((kind = 'signal') = (signal_id IS NOT NULL));

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['signal_definitions', 'signal_settings', 'signal_preferences', 'signals'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
