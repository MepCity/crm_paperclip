-- Authorship must not keep a person in the organisation: posts, comments and configuration
-- rows stay, under the former member's name. Every restricting reference to memberships is
-- replaced by one to users.
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT c.conrelid::regclass AS table_name, c.conname, a.attname AS column_name
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[2]
    WHERE c.contype = 'f' AND c.confrelid = 'memberships'::regclass AND c.confdeltype = 'r'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', fk.table_name, fk.conname);
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES users (id) ON DELETE RESTRICT',
      fk.table_name,
      left(replace(fk.table_name::text, '"', '') || '_' || fk.column_name || '_users_fkey', 63),
      fk.column_name
    );
  END LOOP;
END
$$;
