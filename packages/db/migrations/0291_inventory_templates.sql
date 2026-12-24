-- Templates of printed documents (ADR 0048): quotes, sales orders, purchase orders and invoices.
CREATE TABLE inventory_template_folders (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX inventory_template_folders_name
  ON inventory_template_folders (organization_id, created_by, lower(name));

CREATE TABLE inventory_templates (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- Data of our own shape, checked on every write; its texts are cleaned HTML.
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  -- A save names the revision it was made from.
  revision integer NOT NULL DEFAULT 1,
  -- Came with the product; nobody in the organization made it.
  ready boolean NOT NULL DEFAULT false,
  visibility text NOT NULL CHECK (visibility IN ('private', 'shared', 'public')),
  -- Everybody who sees a public template may change it.
  public_edit boolean NOT NULL DEFAULT false,
  folder_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  modified_by uuid,
  modified_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  PRIMARY KEY (organization_id, id),
  CHECK (ready OR created_by IS NOT NULL),
  FOREIGN KEY (organization_id, folder_id)
    REFERENCES inventory_template_folders (organization_id, id)
);
CREATE INDEX inventory_templates_module_idx ON inventory_templates (organization_id, module);

CREATE TABLE inventory_template_shares (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  template_id uuid NOT NULL,
  user_id uuid,
  role_id uuid,
  group_id uuid,
  can_edit boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id, id),
  CHECK (num_nonnulls(user_id, role_id, group_id) = 1),
  FOREIGN KEY (organization_id, template_id) REFERENCES inventory_templates (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, role_id) REFERENCES access_roles (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, group_id) REFERENCES access_groups (organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX inventory_template_shares_one ON inventory_template_shares
  (organization_id, template_id, coalesce(user_id, role_id, group_id));

CREATE TABLE inventory_template_favorites (
  organization_id uuid NOT NULL,
  template_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (organization_id, template_id, user_id),
  FOREIGN KEY (organization_id, template_id) REFERENCES inventory_templates (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);

-- Images of templates. Without a template: an upload of an editor that has not saved yet, or
-- (`logo`) the one logo of the organization, which every template can show.
CREATE TABLE inventory_template_files (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  template_id uuid,
  blob_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  logo boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK (NOT logo OR template_id IS NULL),
  FOREIGN KEY (organization_id, template_id) REFERENCES inventory_templates (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, blob_id) REFERENCES content_blobs (organization_id, id)
);
CREATE INDEX inventory_template_files_template_idx ON inventory_template_files (organization_id, template_id);
CREATE INDEX inventory_template_files_blob_idx ON inventory_template_files (organization_id, blob_id);
CREATE UNIQUE INDEX inventory_template_files_logo ON inventory_template_files (organization_id) WHERE logo;

-- What a document of a module and layout is printed with unless somebody chooses another one.
CREATE TABLE inventory_template_defaults (
  organization_id uuid NOT NULL,
  module text NOT NULL,
  layout_id text NOT NULL CHECK (length(layout_id) BETWEEN 1 AND 200),
  template_id uuid NOT NULL,
  PRIMARY KEY (organization_id, module, layout_id),
  FOREIGN KEY (organization_id, template_id) REFERENCES inventory_templates (organization_id, id) ON DELETE CASCADE
);

-- One row once the ready templates were added, so a deleted one does not come back.
CREATE TABLE inventory_template_ready (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['inventory_template_folders', 'inventory_templates',
    'inventory_template_shares', 'inventory_template_favorites', 'inventory_template_files',
    'inventory_template_defaults', 'inventory_template_ready'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
