-- A mailbox that is connected to another address and back gets a new receiving account when no
-- message of the first one is left. What must not be received again is known by the address too.
ALTER TABLE mail_receive_skips ADD COLUMN mailbox_address text;

UPDATE mail_receive_skips s SET mailbox_address = coalesce(
  (SELECT lower(btrim(m.gmail_mailbox_address)) FROM mail_messages m
    WHERE m.organization_id = s.organization_id AND m.mailbox_id = s.mailbox_id
      AND m.gmail_account = s.account AND m.gmail_mailbox_address IS NOT NULL LIMIT 1),
  (SELECT lower(btrim(b.address)) FROM mail_mailboxes b
    WHERE b.organization_id = s.organization_id AND b.id = s.mailbox_id
      AND b.receive_account = s.account));

CREATE INDEX mail_receive_skips_address_idx ON mail_receive_skips
  (organization_id, mailbox_id, mailbox_address, message_key);
