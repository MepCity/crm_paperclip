-- Only open reminders of removed activities can be deleted. General notification deletion
-- stays unavailable to the application role.
CREATE FUNCTION clear_removed_activity_notices(p_modules text[], p_ids text[]) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  DELETE FROM public.notifications AS notice
    USING unnest(p_modules, p_ids) AS gone(module, id)
    WHERE notice.organization_id = public.current_org_id()
      AND notice.kind = 'activity_reminder' AND notice.read_at IS NULL
      AND gone.module IN ('Calls', 'Tasks', 'Events')
      AND notice.subject->>'recordId' = gone.id
      AND COALESCE(notice.subject->>'recordModule', gone.module) = gone.module
      AND NOT EXISTS (
        SELECT FROM public.record_store_entries AS active
          WHERE active.organization_id = notice.organization_id AND active.kind = 'record'
            AND active.module = gone.module AND active.entry_key = gone.id
      );
$$;

ALTER FUNCTION clear_removed_activity_notices(text[], text[]) OWNER TO crm_owner;
REVOKE ALL ON FUNCTION clear_removed_activity_notices(text[], text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION clear_removed_activity_notices(text[], text[]) TO crm_app;
