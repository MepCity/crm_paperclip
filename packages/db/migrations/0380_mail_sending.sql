-- Whether the organization writes to people at all. Without a row, and for every row there is
-- now, nothing leaves until an administrator opens it.
ALTER TABLE mail_sender_settings
  ADD COLUMN sending text NOT NULL DEFAULT 'closed'
    CHECK (sending IN ('closed', 'test', 'open')),
  ADD COLUMN test_address text,
  ADD COLUMN sending_revision integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT mail_sender_settings_test_has_address
    CHECK (sending <> 'test' OR test_address IS NOT NULL);
