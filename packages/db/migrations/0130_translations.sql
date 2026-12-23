-- Whether an organization shows the names it translated. No row means it does not.
CREATE TABLE translation_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE translation_languages (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  language text NOT NULL CHECK (length(language) BETWEEN 2 AND 10),
  active boolean NOT NULL DEFAULT true,
  -- Name key to [the name it was made for, the translation]; replaced as a whole by an import.
  names jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(names) = 'object'),
  added_by uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, language)
);

CREATE TABLE translation_imports (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  language text NOT NULL,
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  imported_by uuid NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  -- Name key to [before, after], each as in translation_languages.names or null.
  changes jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'object'),
  added integer NOT NULL,
  updated integer NOT NULL,
  removed integer NOT NULL,
  unchanged integer NOT NULL,
  -- Keys of names that were deleted between the export and the import.
  gone jsonb NOT NULL CHECK (jsonb_typeof(gone) = 'array'),
  undone_by uuid,
  undone_at timestamptz,
  PRIMARY KEY (organization_id, id),
  CHECK ((undone_by IS NULL) = (undone_at IS NULL))
);
CREATE INDEX translation_imports_recent ON translation_imports (organization_id, imported_at DESC);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['translation_settings', 'translation_languages', 'translation_imports'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
