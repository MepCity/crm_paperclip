-- A6-13: only a verified organization address may send. No provider verifies one yet, so every
-- address stays 'unverified' until a mail provider is connected; the state exists for that step.
ALTER TABLE organization_email_addresses DROP CONSTRAINT IF EXISTS organization_email_addresses_status_check;--> statement-breakpoint
ALTER TABLE organization_email_addresses ADD CONSTRAINT organization_email_addresses_status_check CHECK (status IN ('unverified', 'verified'));
