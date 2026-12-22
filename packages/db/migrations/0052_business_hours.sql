-- The organization's working week and days off; personal calendar preferences may differ.
ALTER TABLE "organizations" ADD COLUMN "business_hours" jsonb
  CHECK (jsonb_typeof("business_hours") = 'object');
ALTER TABLE "organizations" ADD COLUMN "holidays" jsonb DEFAULT '[]'::jsonb NOT NULL
  CHECK (jsonb_typeof("holidays") = 'array');
ALTER TABLE calendar_preferences ADD COLUMN default_view text DEFAULT 'day' NOT NULL
  CHECK (default_view IN ('day', 'week', 'month'));
