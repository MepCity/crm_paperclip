-- The bell tells who won an A/B test of a web form (ADR 0060). Kinds that another migration added
-- stay allowed.
DO $$
DECLARE rule text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT rule FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check';
  ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
  EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check '
    || replace(rule, 'ARRAY[', 'ARRAY[''webform_ab_test''::text, ');
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check'))
    NOT LIKE '%webform_ab_test%' THEN
    RAISE EXCEPTION 'The kinds of notifications could not be extended.';
  END IF;
END $$;
