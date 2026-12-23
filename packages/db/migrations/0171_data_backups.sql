-- Backups of an organization's records and files. The schedule holds the next time in itself, so a
-- restart loses nothing; the archives lie on disk and only their names and sizes are stored here.
CREATE TABLE data_backup_schedules (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  frequency text NOT NULL CHECK (frequency IN ('biweekly', 'weekly', 'monthly_date', 'monthly_weekday')),
  -- Sunday 0 … Saturday 6.
  weekday smallint CHECK (weekday BETWEEN 0 AND 6),
  month_day smallint CHECK (month_day BETWEEN 1 AND 31),
  -- Which of the month's weekdays; 5 is the last one.
  month_week smallint CHECK (month_week BETWEEN 1 AND 5),
  next_run_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((frequency = 'monthly_date') = (month_day IS NOT NULL)),
  CHECK ((frequency = 'monthly_date') = (weekday IS NULL)),
  CHECK ((frequency = 'monthly_weekday') = (month_week IS NOT NULL))
);

CREATE TABLE data_backups (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  origin text NOT NULL CHECK (origin IN ('now', 'schedule')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'ready', 'failed', 'expired')),
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  expires_at timestamptz,
  record_count integer,
  file_count integer,
  -- Files whose bytes were not on disk any more; the archive names them.
  missing_files integer NOT NULL DEFAULT 0,
  parts jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(parts) = 'array'),
  PRIMARY KEY (organization_id, id),
  CHECK (status <> 'ready' OR (finished_at IS NOT NULL AND expires_at IS NOT NULL))
);
-- One at a time, whatever starts it.
CREATE UNIQUE INDEX data_backups_pending ON data_backups (organization_id)
  WHERE status IN ('queued', 'running');
CREATE INDEX data_backups_newest ON data_backups (organization_id, requested_at DESC);

CREATE TABLE data_backup_log (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  event text NOT NULL CHECK (event IN
    ('scheduled', 'stopped', 'requested', 'ready', 'failed', 'skipped', 'downloaded', 'expired')),
  -- Null for what the schedule and the clock did.
  actor_id uuid,
  detail text CHECK (length(detail) BETWEEN 1 AND 300),
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX data_backup_log_newest ON data_backup_log (organization_id, occurred_at DESC, id DESC);

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'mention', 'post_comment', 'post_like', 'followed_update', 'approval_assigned',
  'approval_decided', 'review_assigned', 'review_decided', 'webform_submission', 'workflow_rule',
  'journey_notification', 'activity_reminder', 'data_backup'
));

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['data_backup_schedules', 'data_backups', 'data_backup_log'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON data_backup_schedules TO crm_app;
GRANT SELECT, INSERT, UPDATE ON data_backups TO crm_app;
GRANT SELECT, INSERT ON data_backup_log TO crm_app;
