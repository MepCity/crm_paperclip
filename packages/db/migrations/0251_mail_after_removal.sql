-- Mail that belongs to a record outlives the membership of whoever wrote or received it (ADR 0009
-- Addendum B): `removeMember` takes the private rest away, so the mailbox refers to the person.
DO $$
DECLARE fk text;
BEGIN
  SELECT conname INTO STRICT fk FROM pg_constraint
    WHERE conrelid = 'mail_mailboxes'::regclass AND contype = 'f'
      AND confrelid = 'memberships'::regclass;
  EXECUTE format('ALTER TABLE mail_mailboxes DROP CONSTRAINT %I', fk);
  SELECT conname INTO STRICT fk FROM pg_constraint
    WHERE conrelid = 'mail_links'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%module%';
  EXECUTE format('ALTER TABLE mail_links DROP CONSTRAINT %I', fk);
END $$;
ALTER TABLE mail_mailboxes ADD CONSTRAINT mail_mailboxes_owner_users_fkey
  FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT;

-- Every record that has an Emails card.
ALTER TABLE mail_links ADD CONSTRAINT mail_links_module_check
  CHECK (module IN ('leads', 'contacts', 'accounts', 'deals', 'quotes', 'invoices'));

-- Like `unread`, this is the owner's own mark.
ALTER TABLE mail_messages ADD COLUMN starred boolean NOT NULL DEFAULT false;
