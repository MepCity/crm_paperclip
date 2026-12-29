-- Whether the organization writes to people at all. Without a row, and for every row there is
-- now, nothing leaves until an administrator opens it.
ALTER TABLE mail_sender_settings
  ADD COLUMN sending text NOT NULL DEFAULT 'closed'
    CHECK (sending IN ('closed', 'test', 'open')),
  ADD COLUMN test_address text,
  ADD COLUMN sending_revision integer NOT NULL DEFAULT 0,
  -- When this permission began. What was asked for or came due before is not sent any more.
  ADD COLUMN sending_since timestamptz NOT NULL DEFAULT now(),
  -- Since when `test_address` may be written to without a break: a change between the trial and
  -- everybody takes nothing away from it.
  ADD COLUMN test_address_since timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT mail_sender_settings_test_has_address
    CHECK (sending <> 'test' OR test_address IS NOT NULL);

-- When somebody or an automation asked for the mail. Null, as in every row there is now: before
-- every permission.
ALTER TABLE mail_outbox
  ADD COLUMN requested_at timestamptz,
  -- The right its writer needs, read again before it leaves: for this module, whichever it is, or
  -- without one for any. A row that names none needs the ordinary one.
  ADD COLUMN sending_right text NOT NULL DEFAULT 'email'
    CHECK (sending_right IN ('email', 'mass_email', 'none')),
  ADD COLUMN record_module text,
  ADD COLUMN record_id text,
  -- The draft it was sent from and what its writer had decided then, as a hash: the same draft in
  -- the same state is this message. Null for mail without a draft, and once it failed for good and
  -- was sent anew.
  ADD COLUMN draft_state text;
CREATE INDEX mail_outbox_draft_state ON mail_outbox (organization_id, draft_state)
  WHERE draft_state IS NOT NULL;
ALTER TABLE mass_mails ADD COLUMN requested_at timestamptz;

-- The sender its writer saw when they sent the draft or chose one, so that the window shows the
-- same again. Whether they chose it: another default is no decision of theirs.
ALTER TABLE mail_drafts
  ADD COLUMN sender_id text,
  ADD COLUMN sender_chosen boolean NOT NULL DEFAULT false;

-- When what started the run happened, by the clock of the database; a run that waits for a time of
-- its own has `due_at` as well. Null, as in every row there is now: nobody knows.
ALTER TABLE automation_runs ADD COLUMN asked_at timestamptz;
ALTER TABLE automation_runs ALTER COLUMN asked_at SET DEFAULT clock_timestamp();
