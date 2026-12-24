-- One e-mail template sent to many records (ADR 0051).
CREATE TABLE mass_mails (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  template_id uuid,
  template_name text NOT NULL,
  -- Null: chosen records, which are in mass_mail_recipients. Otherwise the list, read when it starts.
  list_query jsonb CHECK (jsonb_typeof(list_query) = 'object'),
  list_name text NOT NULL DEFAULT '',
  mailbox_id text NOT NULL CHECK (length(mailbox_id) BETWEEN 1 AND 256),
  status text NOT NULL CHECK (status IN ('scheduled', 'sending', 'sent', 'stopped')),
  -- Why it stopped, as a code.
  stop_reason text,
  scheduled_at timestamptz NOT NULL,
  -- Set once the recipients are settled and their places in the daily limit are taken.
  started_at timestamptz,
  finished_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Counts the starts; the job of an earlier one does nothing.
  generation integer NOT NULL DEFAULT 1,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, template_id)
    REFERENCES email_templates (organization_id, id) ON DELETE SET NULL (template_id)
);
CREATE INDEX mass_mails_module_idx ON mass_mails (organization_id, module, created_at DESC);
CREATE INDEX mass_mails_open_idx ON mass_mails (organization_id, scheduled_at)
  WHERE status IN ('scheduled', 'sending');

CREATE TABLE mass_mail_recipients (
  organization_id uuid NOT NULL,
  mass_mail_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  -- Null once the person was erased. The address is only in the message itself.
  record_id text CHECK (length(record_id) BETWEEN 1 AND 256),
  state text NOT NULL CHECK (state IN ('chosen', 'waiting', 'written', 'skipped')),
  -- Why it was skipped, as a code.
  reason text,
  -- The message in the outbox; what became of it is read there.
  outbox_id text,
  PRIMARY KEY (organization_id, mass_mail_id, position),
  CHECK ((state = 'written') = (outbox_id IS NOT NULL)),
  FOREIGN KEY (organization_id, mass_mail_id) REFERENCES mass_mails (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX mass_mail_recipients_record_idx ON mass_mail_recipients (organization_id, record_id);

-- Messages of one day in the zone of the organization, counted when their places are taken.
CREATE TABLE mass_mail_days (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  day date NOT NULL,
  used integer NOT NULL CHECK (used >= 0),
  PRIMARY KEY (organization_id, day)
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['mass_mails', 'mass_mail_recipients', 'mass_mail_days'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
