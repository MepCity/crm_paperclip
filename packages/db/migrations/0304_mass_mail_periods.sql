-- The day a daily limit is counted in ends once, whatever happens to the time zone of the organization
-- meanwhile (ADR 0051): one row for each organization with that moment instead of one for each date.
DELETE FROM mass_mail_days d USING mass_mail_days later
  WHERE later.organization_id = d.organization_id AND later.day > d.day;
ALTER TABLE mass_mail_days ADD COLUMN ends_at timestamptz;
UPDATE mass_mail_days d SET ends_at = (d.day + 1)::timestamp AT TIME ZONE o.time_zone
  FROM organizations o WHERE o.id = d.organization_id;
ALTER TABLE mass_mail_days ALTER COLUMN ends_at SET NOT NULL, DROP CONSTRAINT mass_mail_days_pkey,
  DROP COLUMN day, ADD PRIMARY KEY (organization_id);
