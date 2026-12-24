-- Whose records people see besides their own (ADR 0056): those of the roles below theirs, or those
-- of the people who report to them. The lines between people are kept while roles decide.
ALTER TABLE organizations
  ADD COLUMN people_hierarchy text NOT NULL DEFAULT 'roles'
    CHECK (people_hierarchy IN ('roles', 'reporting')),
  -- Who looks after people without a manager: administrators only, or the roles above them too.
  ADD COLUMN unmanaged_people text NOT NULL DEFAULT 'administrators'
    CHECK (unmanaged_people IN ('administrators', 'superiors')),
  ADD COLUMN hierarchy_updated_by uuid,
  ADD COLUMN hierarchy_updated_at timestamptz;

ALTER TABLE member_access
  ADD COLUMN reports_to uuid,
  ADD CONSTRAINT member_access_reports_to_other CHECK (reports_to <> user_id),
  -- Whoever reported to somebody who leaves has no manager until one is chosen.
  ADD CONSTRAINT member_access_reports_to_fk FOREIGN KEY (organization_id, reports_to)
    REFERENCES member_access (organization_id, user_id) ON DELETE SET NULL (reports_to);
CREATE INDEX member_access_reports_to_idx ON member_access (organization_id, reports_to)
  WHERE reports_to IS NOT NULL;
