-- Company Details (A6-10): the organization's own contact data, shown and edited per organization.
ALTER TABLE "organizations" ADD COLUMN "company_email" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "company_phone" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "company_mobile" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "company_fax" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "company_website" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "company_address" text;
