-- Partners use the same portal as customers, through groups of their own (ADR 0047).
ALTER TABLE portal_user_types
  ADD COLUMN program_id uuid,
  ADD COLUMN tier_id uuid,
  DROP CONSTRAINT portal_user_types_primary_module_check,
  ADD CONSTRAINT portal_user_types_primary_module_check
    CHECK (primary_module IN ('Contacts', 'Partner_Contacts')),
  -- A group is for customers, or for the partners of a program or of one tier of it.
  ADD CONSTRAINT portal_user_types_audience_check CHECK (
    (primary_module = 'Partner_Contacts') = (program_id IS NOT NULL)
    AND (tier_id IS NULL OR program_id IS NOT NULL)),
  ADD CONSTRAINT portal_user_types_program_fkey FOREIGN KEY (organization_id, program_id)
    REFERENCES partner_programs (organization_id, id) ON DELETE CASCADE;
CREATE UNIQUE INDEX portal_user_types_program_idx
  ON portal_user_types (organization_id, program_id, tier_id) NULLS NOT DISTINCT
  WHERE program_id IS NOT NULL;
-- Groups of partners are named after their program and tier, so only the others need a name.
DROP INDEX portal_user_types_org_portal_lower_name_idx;
CREATE UNIQUE INDEX portal_user_types_org_portal_lower_name_idx
  ON portal_user_types (organization_id, portal_id, lower(name)) WHERE program_id IS NULL;

-- The group of a partner is never stored: every request finds it from the partner contact, its
-- company and the place of that company in a program.
ALTER TABLE portal_identities
  ALTER COLUMN user_type_id DROP NOT NULL,
  DROP CONSTRAINT portal_identities_record_module_check,
  ADD CONSTRAINT portal_identities_record_module_check
    CHECK (record_module IN ('Contacts', 'Partner_Contacts')),
  ADD CONSTRAINT portal_identities_group_check
    CHECK ((record_module = 'Contacts') = (user_type_id IS NOT NULL));
