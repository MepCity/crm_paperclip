-- Takes an erased person out of everything beside the records themselves (ADR 0042). The
-- application may not change the audit log or the steps of an approval, so this runs as the owner,
-- for the current organization only, and knows nothing but the records and the address it is given.
CREATE FUNCTION compliance_forget(p_modules text[], p_ids text[], p_email text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  org uuid := public.current_org_id();
  -- Text that holds the address; two characters of LIKE must not act as wildcards.
  held text := '%' || replace(replace(replace(p_email, '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
  IF org IS NULL THEN RAISE EXCEPTION 'An organization is required.'; END IF;
  IF p_email = '' THEN held := NULL; END IF;

  UPDATE public.audit_log SET target_name = NULL
    WHERE organization_id = org AND target_name IS NOT NULL
      AND ((module, target_id) IN (SELECT * FROM unnest(p_modules, p_ids)) OR target_name ILIKE held);

  UPDATE public.approval_actions a SET comment = NULL FROM public.approval_requests r
    WHERE a.organization_id = org AND r.organization_id = org AND r.id = a.request_id
      AND (r.record_module, r.record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  UPDATE public.approval_requests SET record_label = '',
      status = CASE WHEN decided_at IS NULL THEN 'recalled' ELSE status END,
      decided_at = coalesce(decided_at, now())
    WHERE organization_id = org
      AND (record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));

  UPDATE public.notifications SET subject = '{}'::jsonb
    WHERE organization_id = org AND ((subject->>'recordModule', subject->>'recordId')
      IN (SELECT * FROM unnest(p_modules, p_ids)) OR subject::text ILIKE held);

  DELETE FROM public.feed_comments c USING public.feed_posts p
    WHERE c.organization_id = org AND p.organization_id = org AND c.post_id = p.id
      AND (p.record_module, p.record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  DELETE FROM public.feed_comments WHERE organization_id = org
    AND ((record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids)) OR body ILIKE held);
  DELETE FROM public.feed_posts WHERE organization_id = org
    AND ((record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids)) OR body ILIKE held);
  DELETE FROM public.feed_likes WHERE organization_id = org
    AND (record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  DELETE FROM public.feed_follows WHERE organization_id = org AND target_kind = 'record'
    AND (target_module, target_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  DELETE FROM public.recent_items WHERE organization_id = org
    AND (module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));

  UPDATE public.webform_submissions SET payload = NULL WHERE organization_id = org
    AND payload IS NOT NULL
    AND ((record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids))
      OR payload::text ILIKE held);
  DELETE FROM public.record_attributions WHERE organization_id = org
    AND (record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));

  UPDATE public.automation_runs SET record_label = '', snapshot = NULL WHERE organization_id = org
    AND ((module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids))
      OR snapshot::text ILIKE held);
  DELETE FROM public.jobs WHERE organization_id = org AND status <> 'running'
    AND payload::text ILIKE held;
  DELETE FROM public.cadence_enrollments WHERE organization_id = org
    AND (record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  DELETE FROM public.journey_instances WHERE organization_id = org
    AND (record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  UPDATE public.function_runs SET input = NULL, arguments = '{}'::jsonb, log = '[]'::jsonb,
      result = NULL, message = NULL
    WHERE organization_id = org AND ((record_module, record_id)
      IN (SELECT * FROM unnest(p_modules, p_ids))
      OR concat(input::text, arguments::text, log::text, result::text, message) ILIKE held);
  DELETE FROM public.wizard_drafts WHERE organization_id = org
    AND (record_id = ANY (p_ids) OR form_values::text ILIKE held);
  DELETE FROM public.wizard_submissions WHERE organization_id = org
    AND (module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  DELETE FROM public.kiosk_runs WHERE organization_id = org
    AND ((module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids)) OR state::text ILIKE held);

  DELETE FROM public.portal_identities WHERE organization_id = org
    AND ((record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids))
      OR email = lower(p_email));
  DELETE FROM public.mail_drafts WHERE organization_id = org
    AND ((record_module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids))
      OR concat_ws(' ', to_text, cc_text, bcc_text, subject, body_html) ILIKE held);
  DELETE FROM public.calendar_invitation_states WHERE organization_id = org
    AND state::text ILIKE held;
  DELETE FROM public.calendar_incoming_invitations WHERE organization_id = org
    AND request::text ILIKE held;

  DELETE FROM public.public_endpoint_keys k USING public.compliance_links l
    WHERE k.organization_id = org AND k.kind = 'compliance' AND l.organization_id = org
      AND k.target_id = l.id
      AND (l.module, l.record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  DELETE FROM public.compliance_links WHERE organization_id = org
    AND (module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  DELETE FROM public.compliance_requests WHERE organization_id = org
    AND (module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  DELETE FROM public.compliance_history WHERE organization_id = org
    AND (module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
  DELETE FROM public.compliance_records WHERE organization_id = org
    AND (module, record_id) IN (SELECT * FROM unnest(p_modules, p_ids));
END $$;

ALTER FUNCTION compliance_forget(text[], text[], text) OWNER TO crm_owner;
REVOKE ALL ON FUNCTION compliance_forget(text[], text[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION compliance_forget(text[], text[], text) TO crm_app;
