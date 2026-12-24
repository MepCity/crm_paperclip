-- The filters a person saved on a view of a list, next to their other choices for that view.
ALTER TABLE custom_view_user_state ADD COLUMN filters jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(filters) = 'array' AND pg_column_size(filters) <= 1000000);
