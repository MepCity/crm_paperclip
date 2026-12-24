-- What production gave a person when they were put on the list of a sandbox (ADR 0043). Once
-- production changes any of it, the sandbox is closed to them until the list is saved again.
ALTER TABLE sandbox_users
  ADD COLUMN role text,
  ADD COLUMN profile_id uuid,
  ADD COLUMN role_id uuid,
  -- Whether the profile allowed to manage sandboxes; losing that closes the sandbox as well.
  ADD COLUMN manages boolean NOT NULL DEFAULT false;

UPDATE sandbox_users u SET role = m.role, profile_id = a.profile_id, role_id = a.role_id,
  manages = p.kind = 'administrator'
    OR coalesce(p.permissions #>> '{admin,manageSandbox}' = 'true', false)
FROM memberships m, member_access a, access_profiles p
WHERE m.organization_id = u.organization_id AND m.user_id = u.user_id
  AND a.organization_id = u.organization_id AND a.user_id = u.user_id
  AND p.organization_id = a.organization_id AND p.id = a.profile_id;
