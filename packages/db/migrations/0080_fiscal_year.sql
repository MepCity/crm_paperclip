-- The organization's fiscal year; null until an administrator chooses one, which is the calendar year.
ALTER TABLE "organizations" ADD COLUMN "fiscal_year" jsonb
  CHECK (jsonb_typeof("fiscal_year") = 'object');
ALTER TABLE "organizations" ADD COLUMN "fiscal_year_updated_by" uuid;
ALTER TABLE "organizations" ADD COLUMN "fiscal_year_updated_at" timestamp with time zone;
