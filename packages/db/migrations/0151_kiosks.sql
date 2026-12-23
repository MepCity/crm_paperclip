-- Kiosks: guided screens an organization builds, the places they open from, and their runs.
-- `published` is what people use, `draft` what the builder last saved beside it.
CREATE TABLE kiosks (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  name_key text NOT NULL,
  api_name text NOT NULL CHECK (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,49}$'),
  description text NOT NULL DEFAULT '',
  module text,
  enabled boolean NOT NULL DEFAULT false,
  draft jsonb,
  published jsonb,
  version integer NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, name_key),
  CHECK (NOT enabled OR published IS NOT NULL)
);
CREATE UNIQUE INDEX kiosks_api_name ON kiosks (organization_id, lower(api_name));

-- `target` is the module of a record page and the id of a custom button; empty for the home page.
CREATE TABLE kiosk_places (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  kiosk_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('home', 'record', 'button')),
  target text NOT NULL DEFAULT '',
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 100),
  profile_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(profile_ids) = 'array'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, kiosk_id, kind, target),
  FOREIGN KEY (organization_id, kiosk_id) REFERENCES kiosks (organization_id, id)
);

-- One person going through one kiosk. `step` counts the answers: an answer names the step it is
-- for, so a second click or an old window changes nothing. The definition is the one the run
-- began with. `claimed_at` tells a run that is being worked on from one a crash left behind.
CREATE TABLE kiosk_runs (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  kiosk_id uuid NOT NULL,
  user_id text NOT NULL,
  test boolean NOT NULL DEFAULT false,
  place_kind text NOT NULL CHECK (place_kind IN ('test', 'home', 'record', 'button', 'blueprint')),
  place_id text NOT NULL DEFAULT '',
  module text,
  record_id text,
  definition jsonb NOT NULL,
  state jsonb NOT NULL,
  step integer NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('running', 'waiting', 'finished', 'stopped', 'left')),
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, kiosk_id) REFERENCES kiosks (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX kiosk_runs_person
  ON kiosk_runs (organization_id, user_id, kiosk_id, updated_at DESC);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['kiosks', 'kiosk_places', 'kiosk_runs'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
