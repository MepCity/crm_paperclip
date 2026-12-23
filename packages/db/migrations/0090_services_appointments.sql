-- Services and Appointments. As in 0060, every profile keeps its settings and the new modules
-- start with what the profile has on the closest module it already knows, so no profile gains
-- access it was not given: Services follow Products, Appointments follow Meetings.
CREATE FUNCTION pg_temp.with_booking_modules(list jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT list
    || CASE WHEN list ? 'Products' THEN '["Services__s"]'::jsonb ELSE '[]'::jsonb END
    || CASE WHEN list ? 'Meetings' THEN '["Appointments__s"]'::jsonb ELSE '[]'::jsonb END
$$;

DO $$
DECLARE
  profile record;
  perms jsonb;
  path text[];
BEGIN
  FOR profile IN SELECT organization_id, id, permissions FROM access_profiles LOOP
    perms := profile.permissions;
    IF perms #> '{modules,Products}' IS NOT NULL AND perms #> '{modules,Meetings}' IS NOT NULL THEN
      perms := jsonb_set(perms, '{modules}', jsonb_build_object(
        'Services__s', perms #> '{modules,Products}',
        'Appointments__s', perms #> '{modules,Meetings}'
      ) || (perms -> 'modules'));
    END IF;
    FOREACH path SLICE 1 IN ARRAY ARRAY[
      ['importModules', ''], ['exportModules', ''],
      ['email', 'send'], ['email', 'mass'], ['email', 'delete'],
      ['tools', 'massUpdate'], ['tools', 'massDelete'], ['tools', 'changeOwner'],
      ['tools', 'massTransfer'], ['tools', 'convert'], ['tools', 'share'],
      ['tools', 'printView'], ['tools', 'findAndMerge'], ['tools', 'enrollInCadence'],
      ['admin', 'viewAllRecords'], ['admin', 'modifyAllRecords']
    ] LOOP
      path := array_remove(path, '');
      IF jsonb_typeof(perms #> path) = 'array' AND NOT (perms #> path) ?| ARRAY['Services__s', 'Appointments__s'] THEN
        perms := jsonb_set(perms, path, pg_temp.with_booking_modules(perms #> path));
      END IF;
    END LOOP;
    UPDATE access_profiles SET permissions = perms
      WHERE organization_id = profile.organization_id AND id = profile.id;
  END LOOP;
END $$;

DROP FUNCTION pg_temp.with_booking_modules(jsonb);

INSERT INTO access_module_defaults (organization_id, module, level)
SELECT known.organization_id, added.module, known.level
FROM access_module_defaults known
JOIN (VALUES
  ('Services__s', 'Products'),
  ('Appointments__s', 'Meetings')
) AS added (module, source) ON added.source = known.module
ON CONFLICT (organization_id, module) DO NOTHING;

-- Signed-in sessions hold permissions by version.
UPDATE access_versions SET version = version + 1;
