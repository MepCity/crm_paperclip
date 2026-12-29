-- An earlier version could leave the copy of the role behind the profile it follows.
UPDATE memberships m SET role = CASE WHEN p.kind = 'administrator' THEN 'admin' ELSE 'member' END
FROM member_access a
JOIN access_profiles p ON p.organization_id = a.organization_id AND p.id = a.profile_id
WHERE a.organization_id = m.organization_id AND a.user_id = m.user_id
  AND m.role <> CASE WHEN p.kind = 'administrator' THEN 'admin' ELSE 'member' END;
