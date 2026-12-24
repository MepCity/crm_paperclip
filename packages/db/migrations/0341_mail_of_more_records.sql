-- Orders, vendors and cases have an Emails card as well. Modules that another migration added stay
-- allowed.
DO $$
DECLARE rule text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT rule FROM pg_constraint
    WHERE conrelid = 'mail_links'::regclass AND conname = 'mail_links_module_check';
  ALTER TABLE mail_links DROP CONSTRAINT mail_links_module_check;
  EXECUTE 'ALTER TABLE mail_links ADD CONSTRAINT mail_links_module_check '
    || replace(rule, 'ARRAY[', 'ARRAY[''sales_orders''::text, ''purchase_orders''::text, '
      '''vendors''::text, ''cases''::text, ');
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint
    WHERE conrelid = 'mail_links'::regclass AND conname = 'mail_links_module_check'))
    NOT LIKE '%purchase_orders%' THEN
    RAISE EXCEPTION 'The modules of mail links could not be extended.';
  END IF;
END $$;
