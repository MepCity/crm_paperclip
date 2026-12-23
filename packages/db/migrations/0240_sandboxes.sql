-- Sandboxes (ADR 0043). A sandbox is an organization of its own; `sandbox_of` names the production
-- organization it was copied from. What is known about it is stored with production.
ALTER TABLE organizations ADD COLUMN sandbox_of uuid REFERENCES organizations(id) ON DELETE RESTRICT;
CREATE INDEX organizations_sandbox_of ON organizations (sandbox_of) WHERE sandbox_of IS NOT NULL;

CREATE TABLE sandboxes (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  -- Random; makes the marks of secrets and the fingerprints useless outside this copy.
  salt text NOT NULL,
  -- The organization that holds the copy; a rebuild makes a new one.
  copy_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 50),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  kind text NOT NULL CHECK (kind IN ('configuration', 'sample', 'partial')),
  -- Settings pages whose items were asked for; null stands for all of them.
  items jsonb CHECK (items IS NULL OR jsonb_typeof(items) = 'array'),
  modules jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(modules) = 'array'),
  record_limit integer NOT NULL DEFAULT 0 CHECK (record_limit BETWEEN 0 AND 10000),
  active boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  built_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX sandboxes_name ON sandboxes (organization_id, lower(name));

-- Who may enter; everybody else gets the same answer as for an address that does not exist.
CREATE TABLE sandbox_users (
  organization_id uuid NOT NULL,
  sandbox_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (organization_id, sandbox_id, user_id),
  FOREIGN KEY (organization_id, sandbox_id) REFERENCES sandboxes(organization_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES memberships(organization_id, user_id)
    ON DELETE CASCADE
);

-- The items as they were when the copy was made. Fingerprints only, never a value.
CREATE TABLE sandbox_baseline (
  organization_id uuid NOT NULL,
  sandbox_id uuid NOT NULL,
  kind text NOT NULL,
  item_key text NOT NULL,
  fingerprint text NOT NULL,
  PRIMARY KEY (organization_id, sandbox_id, kind, item_key),
  FOREIGN KEY (organization_id, sandbox_id) REFERENCES sandboxes(organization_id, id)
    ON DELETE CASCADE
);

-- What was deployed: kinds and names of the items. It outlives the sandbox.
CREATE TABLE sandbox_deployments (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  sandbox_id uuid NOT NULL,
  sandbox_name text NOT NULL,
  deployed_by uuid NOT NULL,
  deployed_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX sandbox_deployments_newest ON sandbox_deployments (organization_id, deployed_at DESC);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY
    ARRAY['sandboxes', 'sandbox_users', 'sandbox_baseline', 'sandbox_deployments'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
