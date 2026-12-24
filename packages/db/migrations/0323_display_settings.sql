-- How a person wants the pages to look and behave (ADR 0061): only what differs from the standard.
-- It belongs to the person, not to an organization, like the language and the formats.
ALTER TABLE "users" ADD COLUMN "display_settings" jsonb DEFAULT '{}'::jsonb NOT NULL
  CHECK (jsonb_typeof("display_settings") = 'object' AND length("display_settings"::text) <= 8000);
