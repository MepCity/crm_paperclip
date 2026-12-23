-- Buttons an administrator puts on the pages of a module. Today a button opens an address, which
-- is filled in and checked again on every click like that of a custom link.
CREATE TABLE custom_buttons (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 30),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 250),
  action text NOT NULL CHECK (action IN ('url')),
  url text NOT NULL CHECK (length(url) BETWEEN 1 AND 3000),
  encoding text NOT NULL,
  place text NOT NULL
    CHECK (place IN ('create', 'edit', 'details', 'list', 'row', 'mass', 'related')),
  -- Layouts whose record pages show the button; empty for the places of a list.
  layout_ids text[] NOT NULL DEFAULT '{}',
  related_list text CHECK (length(related_list) BETWEEN 1 AND 100),
  -- Profiles whose members see the button. A deleted profile stays here without effect.
  profile_ids uuid[] NOT NULL CHECK (cardinality(profile_ids) > 0),
  revision integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK ((place = 'related') = (related_list IS NOT NULL)),
  CHECK ((place IN ('create', 'edit', 'details')) = (cardinality(layout_ids) > 0))
);
CREATE UNIQUE INDEX custom_buttons_name ON custom_buttons (organization_id, module, lower(name));

ALTER TABLE custom_buttons OWNER TO crm_owner;
ALTER TABLE custom_buttons ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON custom_buttons TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON custom_buttons TO crm_app;
