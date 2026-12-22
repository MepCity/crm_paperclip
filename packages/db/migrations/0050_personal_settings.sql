-- Personal formats override the organization's; null follows the organization. `profile` holds the
-- contact details each person keeps about themselves.
ALTER TABLE "users" ADD COLUMN "date_format" text CHECK ("date_format" IN (
  'dd.MM.yyyy', 'dd/MM/yyyy', 'dd-MM-yyyy', 'MM/dd/yyyy', 'MM.dd.yyyy', 'MM-dd-yyyy',
  'yyyy-MM-dd', 'yyyy/MM/dd', 'yyyy.MM.dd'
));--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "time_format" smallint CHECK ("time_format" IN (12, 24));--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "number_format" text CHECK ("number_format" IN (
  'dot-comma', 'comma-dot', 'space-comma', 'apostrophe-dot'
));--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "country_locale" text CHECK ("country_locale" ~ '^[A-Z]{2}$');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "profile" jsonb DEFAULT '{}'::jsonb NOT NULL
  CHECK (jsonb_typeof("profile") = 'object');
