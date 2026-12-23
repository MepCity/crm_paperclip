-- Interface components (ADR 0041): `draft` is what the builder last saved, `published` what people
-- see. Both are data; no code of anybody is kept here.
CREATE TABLE ui_components (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  name_key text NOT NULL,
  api_name text NOT NULL CHECK (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,49}$'),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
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
  CHECK (draft IS NOT NULL OR published IS NOT NULL)
);
CREATE UNIQUE INDEX ui_components_api_name ON ui_components (organization_id, lower(api_name));

CREATE TABLE ui_component_versions (
  organization_id uuid NOT NULL,
  component_id uuid NOT NULL,
  version integer NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  definition jsonb NOT NULL,
  published_by text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, component_id, version),
  FOREIGN KEY (organization_id, component_id)
    REFERENCES ui_components (organization_id, id) ON DELETE CASCADE
);

-- `target` is the module of a record page and the menu folder of a tab.
CREATE TABLE ui_component_places (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  component_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('record', 'tab')),
  target text NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 50),
  arguments jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(arguments) = 'object'),
  profile_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(profile_ids) = 'array'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, component_id) REFERENCES ui_components (organization_id, id)
);
CREATE INDEX ui_component_places_target ON ui_component_places (organization_id, kind, target);

ALTER TABLE custom_buttons
  ADD COLUMN component_id uuid,
  ADD COLUMN component_arguments jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(component_arguments) = 'object'),
  DROP CONSTRAINT custom_buttons_action_check,
  DROP CONSTRAINT custom_buttons_target_check,
  ADD CONSTRAINT custom_buttons_action_check
    CHECK (action IN ('url', 'webTab', 'function', 'kiosk', 'component')),
  ADD CONSTRAINT custom_buttons_target_check CHECK (
    (url <> '') = (action = 'url')
    AND (web_tab_id IS NOT NULL) = (action = 'webTab')
    AND (function_id IS NOT NULL) = (action = 'function')
    AND (kiosk_id IS NOT NULL) = (action = 'kiosk')
    AND (component_id IS NOT NULL) = (action = 'component'));

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ui_components', 'ui_component_versions', 'ui_component_places'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
