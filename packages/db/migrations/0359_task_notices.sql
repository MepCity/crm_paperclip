-- System notices use the same outbox as personal mail, in a private mailbox without credentials.
ALTER TABLE mail_mailboxes ALTER COLUMN owner_user_id DROP NOT NULL;
ALTER TABLE mail_mailboxes ALTER COLUMN provider DROP NOT NULL;
ALTER TABLE mail_mailboxes ADD CONSTRAINT mail_mailboxes_system_check CHECK (
  (id = 'system-notices' AND owner_user_id IS NULL AND provider IS NULL
    AND status = 'disconnected' AND credential_ref IS NULL)
  OR (id <> 'system-notices' AND owner_user_id IS NOT NULL AND provider IS NOT NULL)
);

DO $$
DECLARE current_check text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO STRICT current_check FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check';
  ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
  EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (('
    || current_check || ') OR kind = ''task_assigned'')';
END $$;

CREATE UNIQUE INDEX notifications_task_assigned_once
  ON notifications (organization_id, (subject->>'recordId'))
  WHERE kind = 'task_assigned';
