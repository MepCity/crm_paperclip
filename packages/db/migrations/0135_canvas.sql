-- Page designs (ADR 0029). The definition is data of our own shape, checked before every save.
CREATE TABLE canvas_designs (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  kind text NOT NULL CHECK (kind IN ('detail', 'list')),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  -- Record pages: the layout it was made for. Lists: how the rows are drawn.
  layout_id text CHECK (length(layout_id) BETWEEN 1 AND 200),
  list_style text CHECK (list_style IN ('custom', 'tile', 'table')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  -- Set while a ready-made design keeps its ready-made, translated name.
  ready_key text,
  enabled boolean NOT NULL DEFAULT true,
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK ((kind = 'detail') = (layout_id IS NOT NULL)),
  CHECK ((kind = 'list') = (list_style IS NOT NULL))
);
CREATE UNIQUE INDEX canvas_designs_name ON canvas_designs (organization_id, kind, module, lower(name));

-- Every saved state of a design; the newest ones are kept.
CREATE TABLE canvas_versions (
  organization_id uuid NOT NULL,
  design_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  name text NOT NULL,
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  saved_by uuid,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, design_id, revision),
  FOREIGN KEY (organization_id, design_id) REFERENCES canvas_designs(organization_id, id) ON DELETE CASCADE
);

-- The record page design of a profile. No row means the standard page.
CREATE TABLE canvas_assignments (
  organization_id uuid NOT NULL,
  module text NOT NULL,
  layout_id text NOT NULL,
  profile_id uuid NOT NULL,
  design_id uuid NOT NULL,
  PRIMARY KEY (organization_id, module, layout_id, profile_id),
  FOREIGN KEY (organization_id, design_id) REFERENCES canvas_designs(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, profile_id) REFERENCES access_profiles(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX canvas_assignments_design ON canvas_assignments (organization_id, design_id);

-- Organizations that have received the ready-made list designs, so a deleted one stays deleted.
CREATE TABLE canvas_ready (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  made_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['canvas_designs', 'canvas_versions', 'canvas_assignments', 'canvas_ready'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
