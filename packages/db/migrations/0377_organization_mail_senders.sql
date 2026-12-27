ALTER TABLE organization_email_addresses
  ADD COLUMN delivery_mailbox_id text,
  ADD COLUMN verified_mailbox_address text,
  ADD CONSTRAINT organization_email_addresses_delivery_has_address CHECK (
    delivery_mailbox_id IS NULL OR verified_mailbox_address IS NOT NULL
  ),
  ADD FOREIGN KEY (organization_id, delivery_mailbox_id)
    REFERENCES mail_mailboxes (organization_id, id)
    ON DELETE SET NULL (delivery_mailbox_id);
-- A deleted mailbox leaves the recorded address without a usable binding.

-- An intent keeps the address id if the address is deleted, so it can never fall back to personal mail.
ALTER TABLE mail_outbox ADD COLUMN organization_address_id uuid;
ALTER TABLE mail_messages ADD COLUMN organization_address_id uuid;
CREATE INDEX mail_outbox_queued_organization_address
  ON mail_outbox (organization_id, organization_address_id)
  WHERE status = 'queued' AND organization_address_id IS NOT NULL;

-- Definition reads need the effective status, while the runtime role cannot read memberships
-- or change the stored verification. Return only a boolean for the transaction's organization.
GRANT SELECT (organization_id, user_id) ON public.memberships TO crm_owner;

CREATE FUNCTION public.organization_mail_sender_usable(p_address_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT FROM public.organization_email_addresses a
    JOIN public.mail_mailboxes b ON (b.organization_id, b.id) = (a.organization_id, a.delivery_mailbox_id)
    JOIN public.memberships m ON (m.organization_id, m.user_id) = (b.organization_id, b.owner_user_id)
    WHERE a.organization_id = (SELECT public.current_org_id()) AND a.id = p_address_id
      AND a.status = 'verified' AND b.provider = 'google' AND b.status = 'connected'
      AND b.credential_ref IS NOT NULL AND lower(btrim(b.address)) = a.verified_mailbox_address
  );
$$;
ALTER FUNCTION public.organization_mail_sender_usable(uuid) OWNER TO crm_owner;
REVOKE ALL ON FUNCTION public.organization_mail_sender_usable(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.organization_mail_sender_usable(uuid) TO crm_app;

CREATE TABLE mail_sender_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  default_address_id uuid,
  can_choose boolean NOT NULL DEFAULT true,
  FOREIGN KEY (organization_id, default_address_id)
    REFERENCES organization_email_addresses (organization_id, id)
);

ALTER TABLE mail_sender_settings OWNER TO crm_owner;
ALTER TABLE mail_sender_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mail_sender_settings TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT ON mail_sender_settings TO crm_app;

ALTER TABLE mail_outbox ADD COLUMN internal_sender boolean NOT NULL DEFAULT false;
