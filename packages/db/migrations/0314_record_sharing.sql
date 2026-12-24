-- People hear of a record that is shared with them (ADR 0054). Kinds that another migration added
-- stay allowed.
DO $$
DECLARE rule text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT rule FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check';
  ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
  EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check '
    || replace(rule, 'ARRAY[', 'ARRAY[''record_shared''::text, ');
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check'))
    NOT LIKE '%record_shared%' THEN
    RAISE EXCEPTION 'The kinds of notifications could not be extended.';
  END IF;
END $$;
