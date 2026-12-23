-- Territories live in the record store beside the records they are assigned to (ADR 0040). They
-- decide who may see a record, so every change of them raises the organization's access version in
-- the same transaction: no snapshot built before the change is used after it.
CREATE FUNCTION public.raise_access_version_for_territories() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO public.access_versions (organization_id, version)
    VALUES (CASE WHEN TG_OP = 'DELETE' THEN OLD.organization_id ELSE NEW.organization_id END, 1)
  ON CONFLICT (organization_id) DO UPDATE SET version = public.access_versions.version + 1;
  RETURN NULL;
END $$;
ALTER FUNCTION public.raise_access_version_for_territories() OWNER TO crm_owner;

-- The conditions keep every other entry, the records above all, out of the function.
CREATE TRIGGER territory_written AFTER INSERT OR UPDATE ON record_store_entries
  FOR EACH ROW WHEN (NEW.kind IN ('territory', 'territory_settings'))
  EXECUTE FUNCTION public.raise_access_version_for_territories();
CREATE TRIGGER territory_deleted AFTER DELETE ON record_store_entries
  FOR EACH ROW WHEN (OLD.kind IN ('territory', 'territory_settings'))
  EXECUTE FUNCTION public.raise_access_version_for_territories();

-- Groups can hold the people of a territory, and of those below it.
ALTER TABLE access_group_members DROP CONSTRAINT access_group_members_member_kind_check;
ALTER TABLE access_group_members ADD CONSTRAINT access_group_members_member_kind_check CHECK (
  member_kind IN ('user', 'role', 'role_and_subordinates', 'group', 'territory',
    'territory_and_subordinates')
);
