-- Modules for a group of people (ADR 0046). The module itself is one that was made (ADR 0025);
-- here is who is in it and what each of its own profiles may do. Without a teamspace it is in the
-- ready-made one, which everybody is in.
CREATE TABLE team_modules (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  module text NOT NULL CHECK (module ~ '^CustomModule[1-9][0-9]{0,3}$'),
  teamspace_id uuid,
  profiles jsonb NOT NULL CHECK (jsonb_typeof(profiles) = 'object'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, module),
  -- A teamspace cannot go while a team module lives in it: its people would change unnoticed.
  -- Looked at in the end, so that deleting a whole organization may take them in any order.
  FOREIGN KEY (organization_id, teamspace_id) REFERENCES teamspaces (organization_id, id)
    DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX team_modules_teamspace ON team_modules (organization_id, teamspace_id);

CREATE TABLE team_module_members (
  organization_id uuid NOT NULL,
  module text NOT NULL,
  user_id uuid NOT NULL,
  profile text NOT NULL
    CHECK (profile IN ('administrator', 'manager', 'member', 'participant', 'requester')),
  added_by uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, module, user_id),
  FOREIGN KEY (organization_id, module)
    REFERENCES team_modules (organization_id, module) ON DELETE CASCADE,
  -- Whoever leaves the organization leaves its team modules, and is not in them on return.
  FOREIGN KEY (organization_id, user_id)
    REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX team_module_members_user ON team_module_members (organization_id, user_id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['team_modules', 'team_module_members'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
