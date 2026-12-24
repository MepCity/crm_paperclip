-- ADR 0047: partner companies, partner contacts and deal registrations. As in 0060 and 0090, every
-- profile keeps its settings and a new module starts with what the profile has on the module it is
-- closest to, so no profile gains access it was not given.
CREATE TEMP TABLE partner_module_sources (module text, source text) ON COMMIT DROP;
INSERT INTO partner_module_sources VALUES
  ('Partner_Companies', 'Accounts'),
  ('Partner_Contacts', 'Contacts'),
  ('Deal_Registrations', 'Deals');

DO $$
DECLARE
  profile record;
  pair record;
  perms jsonb;
  path text[];
BEGIN
  FOR profile IN SELECT organization_id, id, permissions FROM access_profiles LOOP
    perms := profile.permissions;
    FOR pair IN SELECT module, source FROM partner_module_sources LOOP
      IF perms #> ARRAY['modules', pair.source] IS NOT NULL THEN
        perms := jsonb_set(perms, '{modules}',
          jsonb_build_object(pair.module, perms #> ARRAY['modules', pair.source])
            || (perms -> 'modules'));
      END IF;
      FOREACH path SLICE 1 IN ARRAY ARRAY[
        ['importModules', ''], ['exportModules', ''],
        ['email', 'send'], ['email', 'mass'], ['email', 'delete'],
        ['tools', 'massUpdate'], ['tools', 'massDelete'], ['tools', 'changeOwner'],
        ['tools', 'massTransfer'], ['tools', 'share'], ['tools', 'printView'],
        ['tools', 'findAndMerge'], ['tools', 'lock'],
        ['admin', 'viewAllRecords'], ['admin', 'modifyAllRecords']
      ] LOOP
        path := array_remove(path, '');
        IF jsonb_typeof(perms #> path) = 'array' AND (perms #> path) ? pair.source
          AND NOT (perms #> path) ? pair.module THEN
          perms := jsonb_set(perms, path, (perms #> path) || to_jsonb(pair.module));
        END IF;
      END LOOP;
    END LOOP;
    UPDATE access_profiles SET permissions = perms
      WHERE organization_id = profile.organization_id AND id = profile.id;
  END LOOP;
END $$;

INSERT INTO access_module_defaults (organization_id, module, level)
SELECT defaults.organization_id, sources.module, defaults.level
FROM access_module_defaults defaults
JOIN partner_module_sources sources ON sources.source = defaults.module
ON CONFLICT (organization_id, module) DO NOTHING;

-- Signed-in sessions hold permissions by version.
UPDATE access_versions SET version = version + 1;
