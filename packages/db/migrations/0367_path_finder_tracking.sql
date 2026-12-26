ALTER TABLE path_finders
  ADD COLUMN description text NOT NULL DEFAULT '',
  ADD COLUMN active_version integer,
  ADD COLUMN tracking_since timestamptz,
  ADD COLUMN updated_by uuid;

CREATE TABLE path_finder_versions (
  organization_id uuid NOT NULL,
  finder_id uuid NOT NULL,
  number integer NOT NULL CHECK (number > 0),
  stages jsonb NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, finder_id, number),
  FOREIGN KEY (organization_id, finder_id) REFERENCES path_finders ON DELETE CASCADE
);

CREATE TABLE path_finder_trails (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  finder_id uuid NOT NULL,
  version integer NOT NULL,
  started_at timestamptz NOT NULL,
  entered_at timestamptz NOT NULL,
  closed boolean NOT NULL DEFAULT false,
  latest_event text NOT NULL,
  latest_order bigint NOT NULL,
  identifiers text[] NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, finder_id, version) REFERENCES path_finder_versions ON DELETE CASCADE
);
CREATE INDEX path_finder_trail_version ON path_finder_trails (organization_id, finder_id, version);
CREATE INDEX path_finder_open_trails ON path_finder_trails
  (organization_id, finder_id, version, entered_at DESC, latest_order DESC, id DESC) WHERE NOT closed;
CREATE INDEX path_finder_open_identifiers ON path_finder_trails USING gin (identifiers) WHERE NOT closed;

CREATE TABLE path_finder_visits (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  trail_id uuid NOT NULL,
  event_id text NOT NULL,
  event_order bigint NOT NULL,
  position integer NOT NULL,
  occurred_at timestamptz NOT NULL,
  stage_id text NOT NULL,
  stage_name text NOT NULL,
  record_module text,
  record_id text,
  UNIQUE (organization_id, trail_id, event_id, position),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, trail_id) REFERENCES path_finder_trails ON DELETE CASCADE
);
CREATE INDEX path_finder_visit_order ON path_finder_visits
  (organization_id, trail_id, occurred_at DESC, event_order DESC, position DESC);
CREATE INDEX path_finder_visit_record ON path_finder_visits (organization_id, record_module, record_id);
CREATE INDEX path_finder_visit_retention ON path_finder_visits (organization_id, occurred_at);

CREATE TABLE path_finder_events (
  organization_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  id text NOT NULL,
  event_order bigint GENERATED ALWAYS AS IDENTITY,
  occurred_at timestamptz NOT NULL,
  record_module text,
  record_id text,
  facts jsonb,
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX path_finder_event_retention ON path_finder_events (organization_id, occurred_at);
CREATE INDEX path_finder_pending_events ON path_finder_events (organization_id, occurred_at, event_order)
  WHERE facts IS NOT NULL;
CREATE INDEX path_finder_event_record ON path_finder_events (organization_id, record_module, record_id)
  WHERE facts IS NOT NULL;

CREATE TABLE path_finder_conversion_keys (
  organization_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  record_module text NOT NULL,
  record_id text NOT NULL,
  lead_id text NOT NULL,
  identifiers text[] NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (organization_id, record_module, record_id, lead_id)
);

CREATE INDEX path_finder_conversion_lead ON path_finder_conversion_keys (organization_id, lead_id);
CREATE INDEX path_finder_conversion_retention ON path_finder_conversion_keys (organization_id, occurred_at);

CREATE TABLE path_finder_daily (
  organization_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  day date NOT NULL,
  trails integer NOT NULL DEFAULT 0,
  visits integer NOT NULL DEFAULT 0,
  limited boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id, day)
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'path_finder_versions', 'path_finder_trails', 'path_finder_visits',
    'path_finder_events', 'path_finder_conversion_keys', 'path_finder_daily'
  ] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', table_name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', table_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', table_name);
  END LOOP;
END $$;
