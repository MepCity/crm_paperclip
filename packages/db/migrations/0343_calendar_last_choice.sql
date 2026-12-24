-- The calendar opens the way it was left. A person who only switched the view has no working week of
-- their own yet, so those columns may stay empty and the hours of the organization go on to apply.
ALTER TABLE calendar_preferences
  ALTER COLUMN week_starts_on DROP NOT NULL,
  ALTER COLUMN work_days DROP NOT NULL,
  ALTER COLUMN work_start DROP NOT NULL,
  ALTER COLUMN work_end DROP NOT NULL,
  ADD COLUMN kinds text[] CHECK (
    kinds <@ ARRAY['meeting', 'call', 'task', 'appointment']::text[] AND cardinality(kinds) <= 4
  ),
  ADD CONSTRAINT calendar_preferences_week_whole CHECK (
    num_nulls(week_starts_on, work_days, work_start, work_end) IN (0, 4)
  );
