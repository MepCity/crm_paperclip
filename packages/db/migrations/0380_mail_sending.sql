-- Whether the organization writes to people at all. Without a row, and for every row there is
-- now, nothing leaves until an administrator opens it.
ALTER TABLE mail_sender_settings
  ADD COLUMN sending text NOT NULL DEFAULT 'closed'
    CHECK (sending IN ('closed', 'test', 'open')),
  ADD COLUMN test_address text,
  ADD COLUMN sending_revision integer NOT NULL DEFAULT 0,
  -- When this permission began. What was asked for or came due before is not sent any more.
  ADD COLUMN sending_since timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT mail_sender_settings_test_has_address
    CHECK (sending <> 'test' OR test_address IS NOT NULL);

-- When somebody or an automation asked for the mail. Null, as in every row there is now: before
-- every permission.
ALTER TABLE mail_outbox ADD COLUMN requested_at timestamptz;
ALTER TABLE mass_mails ADD COLUMN requested_at timestamptz;
