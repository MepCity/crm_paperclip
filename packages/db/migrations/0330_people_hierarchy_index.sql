-- Finds the people who report to somebody (ADR 0056), also when the reference is emptied.
CREATE INDEX member_access_reports_to_idx ON member_access (organization_id, reports_to)
  WHERE reports_to IS NOT NULL;
