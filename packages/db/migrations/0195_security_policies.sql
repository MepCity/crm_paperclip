-- Security policies of an organization: rules for passwords, a second factor, allowed addresses and
-- sessions. The first policy that names a person and holds a part decides it; the default policy
-- (position null) comes last and is for everybody.
CREATE TABLE security_policies (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  position integer,
  -- [{ kind: user | role | role_and_subordinates | group, id }]
  assignees jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(assignees) = 'array'),
  -- { password?, secondFactor?, addresses?, session? }
  rules jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(rules) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX security_policies_default ON security_policies (organization_id)
  WHERE position IS NULL;
CREATE UNIQUE INDEX security_policies_name ON security_policies (organization_id, lower(name));

ALTER TABLE security_policies OWNER TO crm_owner;
ALTER TABLE security_policies ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON security_policies TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON security_policies TO crm_app;

-- Whether any policy sets a rule. Read together with the organization, so that organizations
-- without rules cost no further query.
ALTER TABLE organizations ADD COLUMN security_rules boolean NOT NULL DEFAULT false;

-- Last sign of a person at the screen; only kept while a rule about idle sessions applies.
ALTER TABLE sessions ADD COLUMN last_seen_at timestamptz;

ALTER TABLE accounts ADD COLUMN password_changed_at timestamptz;
-- The password did not meet the rules when it was last typed. Nothing else is known about it.
ALTER TABLE accounts ADD COLUMN password_weak boolean NOT NULL DEFAULT false;
UPDATE accounts SET password_changed_at = greatest(created_at, updated_at) WHERE password IS NOT NULL;

CREATE FUNCTION public.note_password_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.password IS DISTINCT FROM OLD.password THEN
    NEW.password_changed_at := now();
    NEW.password_weak := false;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounts_password_change BEFORE INSERT OR UPDATE OF password ON accounts
  FOR EACH ROW EXECUTE FUNCTION public.note_password_change();

-- Hashes of replaced passwords, only while a rule forbids using them again. Identity tables, like
-- the ones of the auth library: never readable for the CRM role.
CREATE TABLE password_history (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, password_hash)
);
ALTER TABLE password_history OWNER TO crm_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON password_history TO crm_auth;

-- The authenticator app of a person. It belongs to the account, not to one organization.
CREATE TABLE user_second_factors (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- Sealed (packages/core/src/secrets); never stored or logged in the clear.
  secret text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Null until the first code was typed; until then it protects nothing.
  confirmed_at timestamptz,
  -- Time step of the last accepted code: no code works twice.
  last_step bigint NOT NULL DEFAULT 0,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz
);
ALTER TABLE user_second_factors OWNER TO crm_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_second_factors TO crm_auth;

CREATE TABLE user_recovery_codes (
  user_id uuid NOT NULL REFERENCES user_second_factors(user_id) ON DELETE CASCADE,
  -- SHA-256 of a random code; the code itself is stored nowhere.
  code_hash text NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (user_id, code_hash)
);
ALTER TABLE user_recovery_codes OWNER TO crm_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_recovery_codes TO crm_auth;

-- A sign-in that an organization does not let in because of the address it came from.
ALTER TABLE login_history DROP CONSTRAINT login_history_outcome_check;
ALTER TABLE login_history ADD CONSTRAINT login_history_outcome_check
  CHECK (outcome IN ('success', 'failed', 'blocked'));
