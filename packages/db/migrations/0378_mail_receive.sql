-- supersedes: 79432c8b1d2285e215221977f80bae092d61a3b9e6dc9e2ba72c60fab68afe98
-- The first form also indexed long texts with an "@" and stopped on a database that held one;
-- 0379 brings databases that have run it to the same function and index.
ALTER TABLE mail_mailboxes
  ADD COLUMN receive_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN receive_account uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN receive_since timestamptz,
  ADD COLUMN receive_progress jsonb,
  ADD COLUMN receive_skipped bigint NOT NULL DEFAULT 0;

CREATE INDEX mail_mailboxes_receive_idx ON mail_mailboxes (organization_id, id)
  WHERE receive_enabled AND status = 'connected' AND credential_ref IS NOT NULL;

CREATE UNIQUE INDEX jobs_mail_sync_pending ON jobs (organization_id, (payload->>'mailboxId'))
  WHERE kind = 'mail_sync' AND status IN ('queued', 'running');

ALTER TABLE mail_messages
  ADD COLUMN gmail_account uuid,
  ADD COLUMN gmail_mailbox_address text,
  ADD COLUMN gmail_message_id text,
  ADD COLUMN gmail_unread boolean,
  ADD COLUMN gmail_starred boolean,
  ADD COLUMN gmail_hidden boolean NOT NULL DEFAULT false,
  ADD COLUMN received_for_automation boolean NOT NULL DEFAULT true;

CREATE UNIQUE INDEX mail_messages_gmail_idx ON mail_messages
  (organization_id, mailbox_id, gmail_account, gmail_message_id) WHERE gmail_message_id IS NOT NULL;
CREATE INDEX mail_messages_gmail_address_idx ON mail_messages
  (organization_id, mailbox_id, lower(btrim(gmail_mailbox_address))) WHERE gmail_account IS NOT NULL;
CREATE INDEX mail_messages_header_idx ON mail_messages
  (organization_id, mailbox_id, message_id_header) WHERE message_id_header IS NOT NULL;
-- Organization deliveries are looked up across writer mailboxes within the tenant.
ALTER TABLE mail_outbox
  ADD COLUMN delivery_mailbox_id text,
  ADD COLUMN delivery_mailbox_address text;
CREATE INDEX mail_messages_organization_provider_idx ON mail_messages
  (organization_id, provider_message_key) WHERE organization_address_id IS NOT NULL;
CREATE INDEX mail_messages_organization_header_idx ON mail_messages
  (organization_id, message_id_header) WHERE organization_address_id IS NOT NULL;
ALTER TABLE mail_threads ADD COLUMN receive_thread_id text;
CREATE INDEX mail_threads_receive_target_idx ON mail_threads (organization_id, mailbox_id, receive_thread_id)
  WHERE receive_thread_id IS NOT NULL;
CREATE INDEX mail_threads_provider_idx ON mail_threads
  (organization_id, mailbox_id, provider_thread_key) WHERE provider_thread_key IS NOT NULL;
CREATE INDEX jobs_mail_due_idx ON jobs (run_at, organization_id, id)
  WHERE kind = 'mail_sync' AND status = 'queued';

CREATE FUNCTION jobs_claim(
  p_worker text, p_limit int, p_lease_ms int, p_per_organization int, p_now timestamptz, p_mail boolean
) RETURNS SETOF jobs
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  WITH clock AS (SELECT coalesce(p_now, clock_timestamp()) AS at),
  busy AS (
    SELECT organization_id, count(*) AS running FROM public.jobs
    WHERE status = 'running' AND (kind = 'mail_sync') = p_mail GROUP BY organization_id
  ),
  -- A bounded share per organization, so one busy organization cannot starve the others.
  ranked AS (
    SELECT j.organization_id, j.id, j.run_at,
      row_number() OVER (PARTITION BY j.organization_id ORDER BY j.run_at, j.id)
        + coalesce(b.running, 0) AS place
    FROM public.jobs j CROSS JOIN clock LEFT JOIN busy b USING (organization_id)
    WHERE j.status = 'queued' AND (j.kind = 'mail_sync') = p_mail AND j.run_at <= clock.at
  ),
  due AS (
    SELECT j.organization_id, j.id
    FROM public.jobs j JOIN ranked r USING (organization_id, id)
    WHERE r.place <= p_per_organization AND j.status = 'queued'
    ORDER BY r.run_at, j.id
    LIMIT least(greatest(p_limit, 0), 100)
    FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE public.jobs j SET
    status = 'running', attempts = j.attempts + 1, locked_by = p_worker,
    lease_token = gen_random_uuid(),
    lease_expires_at = clock.at + make_interval(secs => least(greatest(p_lease_ms, 1), 300000) / 1000.0),
    updated_at = clock.at
  FROM due, clock
  WHERE j.organization_id = due.organization_id AND j.id = due.id
  RETURNING j.*;
$$;

ALTER FUNCTION jobs_claim(text, int, int, int, timestamptz, boolean) OWNER TO crm_owner;
REVOKE ALL ON FUNCTION jobs_claim(text, int, int, int, timestamptz, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION jobs_claim(text, int, int, int, timestamptz, boolean) TO crm_app;

ALTER TABLE mail_messages ADD COLUMN gmail_oversized boolean NOT NULL DEFAULT false,
  ADD COLUMN gmail_thread_key text,
  ADD COLUMN reply_to_list jsonb CHECK (jsonb_typeof(reply_to_list) = 'array');
CREATE INDEX mail_messages_reply_idx ON mail_messages (organization_id, mailbox_id, in_reply_to)
  WHERE in_reply_to IS NOT NULL;
CREATE INDEX mail_messages_references_idx ON mail_messages USING gin (reference_ids jsonb_path_ops)
  WHERE thread_id IS NOT NULL;
CREATE INDEX mail_messages_visible_folder_idx ON mail_messages (organization_id, mailbox_id, folder, conversation, at DESC)
  INCLUDE (id) WHERE NOT gmail_hidden;
ALTER TABLE mail_attachments ADD COLUMN gmail_part text;

CREATE FUNCTION mail_participant_addresses(from_list jsonb, to_list jsonb, cc_list jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT ARRAY(SELECT DISTINCT lower(btrim(p->>'address'))
    FROM jsonb_array_elements(from_list || to_list || cc_list) p WHERE p ? 'address')
$$;

-- The candidate index narrows arbitrary custom email fields without indexing CRM metadata.
CREATE FUNCTION mail_record_address_candidates(fields jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT ARRAY(SELECT DISTINCT lower(btrim(value)) FROM jsonb_each_text(fields)
    WHERE value LIKE '%@%' AND octet_length(btrim(value)) <= 320)
$$;

CREATE FUNCTION mail_record_addresses(org uuid, module_name text, fields jsonb)
RETURNS text[] LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT ARRAY(SELECT DISTINCT lower(btrim(fields->>name))
    FROM (
      SELECT unnest(ARRAY['Email', 'Secondary_Email']) AS name
      UNION SELECT f->>'apiName' FROM public.record_store_entries c
        CROSS JOIN LATERAL jsonb_array_elements(c.data->'snapshot'->'fields') f
        WHERE c.organization_id = org AND c.kind = 'customization' AND c.module = ''
          AND c.entry_key = module_name AND f->>'dataType' = 'email'
    ) names WHERE nullif(btrim(fields->>name), '') IS NOT NULL)
$$;

CREATE INDEX mail_records_address_idx ON record_store_entries
  USING gin (mail_record_address_candidates(data->'fields'))
  WHERE kind = 'record' AND module IN ('Leads', 'Contacts', 'Accounts');
-- Whom a received message can belong to, without the mailbox itself and the members. It is worked
-- out when the message arrives: whoever stores a record may not read the identity tables.
ALTER TABLE mail_messages ADD COLUMN gmail_link_addresses text[] NOT NULL DEFAULT '{}';
CREATE INDEX mail_messages_link_addresses_idx ON mail_messages USING gin (gmail_link_addresses)
  WHERE gmail_message_id IS NOT NULL;
CREATE INDEX mail_messages_gmail_mailbox_idx ON mail_messages (organization_id, mailbox_id, gmail_account, id)
  WHERE gmail_message_id IS NOT NULL;

CREATE FUNCTION mail_link_changed_record() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
DECLARE addresses text[] := public.mail_record_addresses(NEW.organization_id, NEW.module, NEW.data->'fields');
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF addresses = public.mail_record_addresses(OLD.organization_id, OLD.module, OLD.data->'fields') THEN
      RETURN NEW;
    END IF;
  END IF;
  IF cardinality(addresses) = 0
    OR (NEW.module = 'Leads' AND NEW.data->'fields'->>'Converted__s' = 'true')
  THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mail-links:' || NEW.organization_id::text, 0));
  INSERT INTO public.mail_links (organization_id, message_id, module, record_id, source, ambiguous)
  SELECT m.organization_id, m.id, lower(NEW.module), NEW.entry_key, 'auto',
    EXISTS (SELECT FROM public.record_store_entries r
      WHERE r.organization_id = NEW.organization_id AND r.kind = 'record'
        AND r.module IN ('Leads', 'Contacts', 'Accounts')
        AND (r.module <> 'Leads' OR r.data->'fields'->>'Converted__s' IS DISTINCT FROM 'true')
        AND (r.module, r.entry_key) <> (NEW.module, NEW.entry_key)
        AND public.mail_record_address_candidates(r.data->'fields') && ARRAY[a.address]
        AND a.address = ANY (public.mail_record_addresses(r.organization_id, r.module, r.data->'fields')))
  FROM public.mail_messages m CROSS JOIN LATERAL (
    SELECT address FROM unnest(addresses) address
    WHERE address = ANY (m.gmail_link_addresses) ORDER BY address LIMIT 1
  ) a
  WHERE m.organization_id = NEW.organization_id AND m.gmail_message_id IS NOT NULL
    AND m.gmail_link_addresses && addresses
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;

CREATE TRIGGER mail_link_changed_record AFTER INSERT OR UPDATE ON record_store_entries
  FOR EACH ROW WHEN (NEW.kind = 'record' AND NEW.module IN ('Leads', 'Contacts', 'Accounts'))
  EXECUTE FUNCTION mail_link_changed_record();

ALTER TABLE mail_mailboxes ADD COLUMN receive_retry_at timestamptz,
  ADD COLUMN receive_failures integer NOT NULL DEFAULT 0;

ALTER TABLE mail_drafts ADD COLUMN reply_to_message_id text;

-- A Google login can be connected in multiple organizations. Only the grant-owning tenant can
-- charge this shared bucket; the table itself gives the application no read or write access.
-- The application checks live membership and sandbox status before calling the quota function.
-- Its owner can lock and recheck the grant without access to the identity tables.
CREATE TABLE mail_google_read_quota (mailbox_key bytea PRIMARY KEY, used_until timestamptz NOT NULL);
ALTER TABLE mail_google_read_quota OWNER TO crm_owner;
ALTER TABLE mail_google_read_quota ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION charge_google_mail_read(org uuid, box_id text, credential text, units integer)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  bucket bytea;
  due timestamptz;
  cost interval := make_interval(secs => units / 30.0);
BEGIN
  IF org IS DISTINCT FROM public.current_org_id() OR units NOT BETWEEN 1 AND 60 THEN RETURN false; END IF;
  SELECT sha256(convert_to(lower(btrim(b.address)), 'UTF8')) INTO bucket
  FROM public.mail_mailboxes b
  WHERE b.organization_id = org AND b.id = box_id AND b.status = 'connected'
    AND b.receive_enabled AND b.credential_ref = credential FOR SHARE OF b;
  IF bucket IS NULL THEN RETURN false; END IF;
  INSERT INTO public.mail_google_read_quota AS q (mailbox_key, used_until)
    VALUES (bucket, clock_timestamp() + cost)
    ON CONFLICT (mailbox_key) DO UPDATE SET used_until = greatest(clock_timestamp(), q.used_until) + cost
      WHERE greatest(clock_timestamp(), q.used_until) + cost <= clock_timestamp() + interval '30 seconds'
    RETURNING used_until INTO due;
  RETURN FOUND;
END $$;
ALTER FUNCTION charge_google_mail_read(uuid, text, text, integer) OWNER TO crm_owner;
REVOKE ALL ON FUNCTION charge_google_mail_read(uuid, text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION charge_google_mail_read(uuid, text, text, integer) TO crm_app;

CREATE FUNCTION has_connected_receiving_mailboxes() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- This is a wake-up hint. Every job checks membership and sandbox status in its tenant.
  SELECT EXISTS (SELECT FROM public.mail_mailboxes b
    WHERE b.status = 'connected' AND b.receive_enabled AND b.credential_ref IS NOT NULL)
$$;
ALTER FUNCTION has_connected_receiving_mailboxes() OWNER TO crm_owner;
REVOKE ALL ON FUNCTION has_connected_receiving_mailboxes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION has_connected_receiving_mailboxes() TO crm_app;

ALTER TABLE mail_oauth_attempts ADD COLUMN receive_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE mail_receive_skips (
  organization_id uuid NOT NULL,
  mailbox_id text NOT NULL,
  account uuid NOT NULL,
  message_key text NOT NULL,
  PRIMARY KEY (organization_id, mailbox_id, account, message_key),
  FOREIGN KEY (organization_id, mailbox_id) REFERENCES mail_mailboxes (organization_id, id) ON DELETE CASCADE
);
ALTER TABLE mail_receive_skips OWNER TO crm_owner;
ALTER TABLE mail_receive_skips ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mail_receive_skips TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON mail_receive_skips TO crm_app;
