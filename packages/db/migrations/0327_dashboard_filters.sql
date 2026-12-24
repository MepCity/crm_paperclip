-- What a whole dashboard can be narrowed by, and what each person keeps it narrowed by.
ALTER TABLE dashboards ADD COLUMN filter jsonb
  CHECK (filter IS NULL OR jsonb_typeof(filter) = 'object');
ALTER TABLE dashboard_user_state ADD COLUMN filter jsonb
  CHECK (filter IS NULL OR jsonb_typeof(filter) = 'object');
