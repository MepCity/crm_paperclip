-- The command window (ADR 0053): client scripts that people start by name, and what each person
-- keeps for the window.
ALTER TABLE client_scripts
  DROP CONSTRAINT client_scripts_module_check,
  DROP CONSTRAINT client_scripts_page_check,
  DROP CONSTRAINT client_scripts_event_check;
ALTER TABLE client_scripts
  -- A command belongs to no module: it runs on whatever page is open.
  ADD CONSTRAINT client_scripts_module_check
    CHECK (length(module) <= 100 AND (page = 'command') = (module = '')),
  ADD CONSTRAINT client_scripts_page_check
    CHECK (page IN ('create', 'edit', 'clone', 'detail', 'list', 'command')),
  ADD CONSTRAINT client_scripts_event_check
    CHECK (event IN ('load', 'change', 'save', 'field', 'before_update', 'before_view_change', 'run'));

CREATE TABLE command_window_state (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  -- Names of the commands used last, newest first; never a record.
  recent jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(recent) = 'array'),
  -- Whether keys open the window and run commands.
  shortcuts boolean NOT NULL DEFAULT true,
  PRIMARY KEY (organization_id, user_id),
  FOREIGN KEY (organization_id, user_id)
    REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);

-- The keys a person gave to a command, for themselves.
CREATE TABLE command_shortcuts (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  script_id uuid NOT NULL,
  keys text NOT NULL CHECK (length(keys) BETWEEN 1 AND 3),
  PRIMARY KEY (organization_id, user_id, script_id),
  UNIQUE (organization_id, user_id, keys),
  FOREIGN KEY (organization_id, user_id)
    REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, script_id)
    REFERENCES client_scripts (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX command_shortcuts_script ON command_shortcuts (organization_id, script_id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['command_window_state', 'command_shortcuts'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
