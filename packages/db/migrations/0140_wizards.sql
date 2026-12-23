-- Wizards split a long record form into connected screens. The definition holds the screens; which
-- profiles may use it stands beside it (an empty list means every profile).
CREATE TABLE wizards (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  layout_id text NOT NULL CHECK (length(layout_id) BETWEEN 1 AND 200),
  enabled boolean NOT NULL DEFAULT true,
  profiles jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(profiles) = 'array'),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX wizards_name ON wizards (organization_id, module, lower(name));

-- The wizard a profile starts with when it creates a record; no row means the standard form.
CREATE TABLE wizard_defaults (
  organization_id uuid NOT NULL,
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  profile_id uuid NOT NULL,
  wizard_id uuid NOT NULL,
  PRIMARY KEY (organization_id, module, profile_id),
  FOREIGN KEY (organization_id, wizard_id) REFERENCES wizards(organization_id, id) ON DELETE CASCADE
);

-- Half-filled forms. A draft belongs to one person: every statement names its user.
CREATE TABLE wizard_drafts (
  organization_id uuid NOT NULL,
  id uuid NOT NULL,
  wizard_id uuid NOT NULL,
  user_id uuid NOT NULL,
  -- The record being edited; null while a new one is written.
  record_id text CHECK (length(record_id) BETWEEN 1 AND 100),
  screen_id text NOT NULL CHECK (length(screen_id) BETWEEN 1 AND 64),
  form_values jsonb NOT NULL CHECK (jsonb_typeof(form_values) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, wizard_id) REFERENCES wizards(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX wizard_drafts_user ON wizard_drafts (organization_id, user_id, updated_at DESC);

-- One row per pressed save: the token makes a double click one record, and the row remembers which
-- wizard a record was written with, so that it is edited with the same one.
CREATE TABLE wizard_submissions (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  token uuid NOT NULL,
  wizard_id uuid NOT NULL,
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  -- Null while the save is under way.
  record_id text CHECK (length(record_id) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id, token),
  FOREIGN KEY (organization_id, wizard_id) REFERENCES wizards(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX wizard_submissions_record
  ON wizard_submissions (organization_id, module, record_id, created_at DESC);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['wizards', 'wizard_defaults', 'wizard_drafts', 'wizard_submissions'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
