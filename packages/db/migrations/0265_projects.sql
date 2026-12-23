-- ADR 0044: Projects. As in 0060 and 0090, every profile keeps its settings and the new module
-- starts with what the profile has on Deals, from which most projects come, so no profile gains
-- access it was not given. Milestones, time records and templates follow Projects.
CREATE FUNCTION pg_temp.with_projects(list jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT list || CASE WHEN list ? 'Deals' THEN '["Projects"]'::jsonb ELSE '[]'::jsonb END
$$;

DO $$
DECLARE
  profile record;
  perms jsonb;
  path text[];
BEGIN
  FOR profile IN SELECT organization_id, id, permissions FROM access_profiles LOOP
    perms := profile.permissions;
    IF perms #> '{modules,Deals}' IS NOT NULL THEN
      perms := jsonb_set(perms, '{modules}',
        jsonb_build_object('Projects', perms #> '{modules,Deals}') || (perms -> 'modules'));
    END IF;
    FOREACH path SLICE 1 IN ARRAY ARRAY[
      ['importModules', ''], ['exportModules', ''],
      ['email', 'send'], ['email', 'mass'], ['email', 'delete'],
      ['tools', 'massUpdate'], ['tools', 'massDelete'], ['tools', 'changeOwner'],
      ['tools', 'massTransfer'], ['tools', 'convert'], ['tools', 'share'],
      ['tools', 'printView'], ['tools', 'findAndMerge'], ['tools', 'lock'],
      ['admin', 'viewAllRecords'], ['admin', 'modifyAllRecords']
    ] LOOP
      path := array_remove(path, '');
      IF jsonb_typeof(perms #> path) = 'array' AND NOT (perms #> path) ? 'Projects' THEN
        perms := jsonb_set(perms, path, pg_temp.with_projects(perms #> path));
      END IF;
    END LOOP;
    UPDATE access_profiles SET permissions = perms
      WHERE organization_id = profile.organization_id AND id = profile.id;
  END LOOP;
END $$;

DROP FUNCTION pg_temp.with_projects(jsonb);

INSERT INTO access_module_defaults (organization_id, module, level)
SELECT organization_id, 'Projects', level FROM access_module_defaults WHERE module = 'Deals'
ON CONFLICT (organization_id, module) DO NOTHING;

-- Signed-in sessions hold permissions by version.
UPDATE access_versions SET version = version + 1;
