-- Mailboxes and what lies in them (ADR 0009 Addendum B). Drafts have their own table (0025). Ids are
-- text because they hold the provider's own. A mailbox and everything in it goes with its owner's
-- membership: the provider keeps the originals.
CREATE TABLE mail_mailboxes (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id text NOT NULL CHECK (length(id) BETWEEN 1 AND 256),
  owner_user_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('google')),
  status text NOT NULL CHECK (status IN ('connected', 'error', 'disconnected')),
  -- Names a row of mail_credentials; never a secret itself.
  credential_ref text CHECK (length(credential_ref) BETWEEN 1 AND 256),
  last_sync_at timestamptz,
  last_error text,
  sync_window_days integer NOT NULL CHECK (sync_window_days > 0),
  folders text[] NOT NULL CHECK (cardinality(folders) > 0 AND folders <@ '{inbox,sent,draft}'::text[]),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, owner_user_id) REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX mail_mailboxes_owner ON mail_mailboxes (organization_id, owner_user_id);
CREATE UNIQUE INDEX mail_mailboxes_credential ON mail_mailboxes (organization_id, credential_ref);

-- What signs in at the provider, sealed by the secret box; the check refuses anything else.
CREATE TABLE mail_credentials (
  organization_id uuid NOT NULL,
  mailbox_id text NOT NULL,
  sealed text NOT NULL CHECK (sealed ~ '^v1(\.[A-Za-z0-9_-]*){4}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, mailbox_id),
  FOREIGN KEY (organization_id, mailbox_id) REFERENCES mail_mailboxes (organization_id, id) ON DELETE CASCADE
);

CREATE TABLE mail_sync_states (
  organization_id uuid NOT NULL,
  mailbox_id text NOT NULL,
  folder text NOT NULL CHECK (folder IN ('inbox', 'sent', 'draft')),
  cursor text,
  last_synced_at timestamptz,
  last_error text,
  PRIMARY KEY (organization_id, mailbox_id, folder),
  FOREIGN KEY (organization_id, mailbox_id) REFERENCES mail_mailboxes (organization_id, id) ON DELETE CASCADE
);

CREATE TABLE mail_threads (
  organization_id uuid NOT NULL,
  id text NOT NULL,
  mailbox_id text NOT NULL,
  source text NOT NULL CHECK (source IN ('provider', 'headers')),
  provider_thread_key text,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, mailbox_id) REFERENCES mail_mailboxes (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX mail_threads_mailbox_idx ON mail_threads (organization_id, mailbox_id);

-- The text of messages, apart from them so that a list never reads it. The sent copy of a message
-- has the same `ref` as the one that waited.
CREATE TABLE mail_bodies (
  organization_id uuid NOT NULL,
  mailbox_id text NOT NULL,
  ref text NOT NULL,
  body text NOT NULL,
  body_html text,
  PRIMARY KEY (organization_id, mailbox_id, ref),
  FOREIGN KEY (organization_id, mailbox_id) REFERENCES mail_mailboxes (organization_id, id) ON DELETE CASCADE
);

-- Images shown in the text (`cid:<blob_id>`).
CREATE TABLE mail_body_images (
  organization_id uuid NOT NULL,
  mailbox_id text NOT NULL,
  ref text NOT NULL,
  blob_id uuid NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (organization_id, mailbox_id, ref, blob_id),
  FOREIGN KEY (organization_id, mailbox_id, ref) REFERENCES mail_bodies (organization_id, mailbox_id, ref) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, blob_id) REFERENCES content_blobs (organization_id, id)
);
CREATE INDEX mail_body_images_blob_idx ON mail_body_images (organization_id, blob_id);

CREATE TABLE mail_messages (
  organization_id uuid NOT NULL,
  id text NOT NULL,
  mailbox_id text NOT NULL,
  thread_id text,
  provider_message_key text NOT NULL,
  message_id_header text,
  in_reply_to text,
  reference_ids jsonb NOT NULL CHECK (jsonb_typeof(reference_ids) = 'array'),
  subject text NOT NULL,
  from_list jsonb NOT NULL CHECK (jsonb_typeof(from_list) = 'array'),
  to_list jsonb NOT NULL CHECK (jsonb_typeof(to_list) = 'array'),
  cc_list jsonb NOT NULL CHECK (jsonb_typeof(cc_list) = 'array'),
  bcc_list jsonb NOT NULL CHECK (jsonb_typeof(bcc_list) = 'array'),
  -- Lower case, to find the answers of a person.
  from_addresses text[] NOT NULL,
  sent_at timestamptz,
  received_at timestamptz,
  folder text NOT NULL CHECK (folder IN ('inbox', 'sent', 'draft')),
  summary text NOT NULL,
  body_ref text,
  unread boolean NOT NULL DEFAULT false,
  shared_by_owner boolean NOT NULL DEFAULT false,
  -- The two things lists are made of: the time that orders them and what belongs together.
  at timestamptz NOT NULL GENERATED ALWAYS AS
    (coalesce(sent_at, received_at, timestamptz '1970-01-01 00:00:00+00')) STORED,
  conversation text NOT NULL GENERATED ALWAYS AS (coalesce('t:' || thread_id, 'm:' || id)) STORED,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, mailbox_id) REFERENCES mail_mailboxes (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, thread_id) REFERENCES mail_threads (organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX mail_messages_provider ON mail_messages (organization_id, mailbox_id, provider_message_key);
CREATE INDEX mail_messages_folder_idx ON mail_messages (organization_id, mailbox_id, folder, conversation, at DESC);
CREATE INDEX mail_messages_thread_idx ON mail_messages (organization_id, thread_id);
CREATE INDEX mail_messages_body_idx ON mail_messages (organization_id, mailbox_id, body_ref);
CREATE INDEX mail_messages_shared_idx ON mail_messages (organization_id, folder) WHERE shared_by_owner;
CREATE INDEX mail_messages_from_idx ON mail_messages USING gin (from_addresses) WHERE folder = 'inbox';

CREATE TABLE mail_attachments (
  organization_id uuid NOT NULL,
  id text NOT NULL,
  message_id text NOT NULL,
  position integer NOT NULL,
  name text NOT NULL,
  size bigint NOT NULL CHECK (size >= 0),
  content_type text NOT NULL,
  storage text NOT NULL CHECK (storage IN ('stored', 'not_stored')),
  -- Where the file came from; `blob_id` is the file itself once this application holds it.
  blob_ref text,
  blob_id uuid,
  PRIMARY KEY (organization_id, id),
  CHECK ((storage = 'stored') = (blob_ref IS NOT NULL)),
  FOREIGN KEY (organization_id, message_id) REFERENCES mail_messages (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, blob_id) REFERENCES content_blobs (organization_id, id)
);
CREATE INDEX mail_attachments_message_idx ON mail_attachments (organization_id, message_id, position);
CREATE INDEX mail_attachments_blob_idx ON mail_attachments (organization_id, blob_id);

CREATE TABLE mail_links (
  organization_id uuid NOT NULL,
  message_id text NOT NULL,
  module text NOT NULL CHECK (module IN ('leads', 'contacts', 'accounts', 'deals')),
  record_id text NOT NULL,
  source text NOT NULL CHECK (source IN ('auto', 'manual')),
  ambiguous boolean NOT NULL,
  PRIMARY KEY (organization_id, message_id, module, record_id),
  FOREIGN KEY (organization_id, message_id) REFERENCES mail_messages (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX mail_links_record_idx ON mail_links (organization_id, module, record_id);

-- What the owner asked to send. `sending` is stored before the provider is called, so a crash in
-- between leaves the question open instead of sending twice (ADR 0010 Q5).
CREATE TABLE mail_outbox (
  organization_id uuid NOT NULL,
  id text NOT NULL,
  mailbox_id text NOT NULL,
  message_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempts integer NOT NULL CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  last_error text,
  scheduled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, mailbox_id) REFERENCES mail_mailboxes (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, message_id) REFERENCES mail_messages (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX mail_outbox_message_idx ON mail_outbox (organization_id, message_id);
CREATE INDEX mail_outbox_waiting_idx ON mail_outbox (organization_id, mailbox_id) WHERE status <> 'sent';

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['mail_mailboxes', 'mail_credentials', 'mail_sync_states',
    'mail_threads', 'mail_bodies', 'mail_body_images', 'mail_messages', 'mail_attachments',
    'mail_links', 'mail_outbox'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT public.current_org_id()))
         WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
