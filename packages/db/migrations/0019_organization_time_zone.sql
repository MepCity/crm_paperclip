-- One time zone per organization; a user may override it for their own screens.
ALTER TABLE "organizations" ADD COLUMN "time_zone" text DEFAULT 'Europe/Istanbul' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "time_zone" text;
