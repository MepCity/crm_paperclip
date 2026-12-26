ALTER TABLE api_usage RENAME COLUMN hour TO bucket;
ALTER TABLE api_usage
  ADD COLUMN application_id text NOT NULL DEFAULT 'legacy',
  ADD COLUMN application_name text NOT NULL DEFAULT '',
  ADD COLUMN last_call_at timestamptz,
  DROP CONSTRAINT api_usage_pkey,
  ADD PRIMARY KEY (organization_id, bucket, method, route, module, user_id, application_id);
ALTER TABLE api_usage ALTER COLUMN application_id SET DEFAULT 'crm';

CREATE TABLE api_usage_notice_settings (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id text NOT NULL DEFAULT 'API' CHECK (id = 'API'),
  enabled boolean NOT NULL DEFAULT false,
  thresholds integer[] NOT NULL DEFAULT ARRAY[80, 100]
    CHECK (cardinality(thresholds) BETWEEN 1 AND 5 AND 0 < ALL(thresholds)
      AND 100 >= ALL(thresholds) AND array_position(thresholds, NULL) IS NULL
      AND (thresholds[1] < thresholds[2]) IS NOT FALSE
      AND (thresholds[2] < thresholds[3]) IS NOT FALSE
      AND (thresholds[3] < thresholds[4]) IS NOT FALSE
      AND (thresholds[4] < thresholds[5]) IS NOT FALSE),
  notified integer[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (organization_id, id)
);

CREATE TABLE api_usage_notice_recipients (
  organization_id uuid NOT NULL,
  settings_id text NOT NULL DEFAULT 'API',
  user_id uuid NOT NULL,
  PRIMARY KEY (organization_id, settings_id, user_id),
  FOREIGN KEY (organization_id, settings_id)
    REFERENCES api_usage_notice_settings (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id)
    REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);

ALTER TABLE api_usage_notice_settings OWNER TO crm_owner;
ALTER TABLE api_usage_notice_recipients OWNER TO crm_owner;
ALTER TABLE api_usage_notice_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_usage_notice_recipients ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON api_usage_notice_settings TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON api_usage_notice_recipients TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON api_usage_notice_settings, api_usage_notice_recipients TO crm_app;

DO $$
DECLARE current_check text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO STRICT current_check FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check';
  ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
  EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (('
    || current_check || ') OR kind = ''api_usage_threshold'')';
END $$;
