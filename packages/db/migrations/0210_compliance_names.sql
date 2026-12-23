-- Names of an erased person that people typed into other records also stand in the audit log, which
-- nobody can correct (ADR 0038). The entries stay, without the name of the record.
CREATE FUNCTION compliance_forget_names(p_names text[]) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  UPDATE public.audit_log a SET target_name = NULL
    WHERE a.organization_id = public.current_org_id() AND a.target_name IS NOT NULL
      AND EXISTS (SELECT 1 FROM unnest(p_names) AS n(name)
        WHERE length(n.name) >= 5 AND position(lower(n.name) IN lower(a.target_name)) > 0);
$$;

ALTER FUNCTION compliance_forget_names(text[]) OWNER TO crm_owner;
REVOKE ALL ON FUNCTION compliance_forget_names(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION compliance_forget_names(text[]) TO crm_app;
