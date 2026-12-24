-- Signals that only this application has are off from now on. Organizations that exist keep hearing
-- of the ones that were on without a choice of their own. Nobody made this change by hand, so
-- `updated_by` names no person.
INSERT INTO signal_settings (organization_id, source, enabled, updated_by)
SELECT organizations.id, source, true, '00000000-0000-0000-0000-000000000000'
FROM organizations
CROSS JOIN unnest(ARRAY[
  'portal_added',
  'portal_changed',
  'appointment_booked',
  'appointment_rescheduled',
  'appointment_cancelled',
  'campaign_responded'
]) AS source
ON CONFLICT (organization_id, source) DO NOTHING;

-- The line of an export stays after its file is gone.
ALTER TABLE transfer_exports DROP CONSTRAINT transfer_exports_file_check;
ALTER TABLE transfer_exports ADD CONSTRAINT transfer_exports_file_check
  CHECK (file IN ('none', 'stored', 'expired', 'dropped', 'missing', 'erased'));
