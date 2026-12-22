-- A request closes when its record is deleted and reopens when the record is restored.
ALTER TABLE approval_requests ADD COLUMN closed_from_status text;
ALTER TABLE approval_actions DROP CONSTRAINT approval_actions_action_check;
ALTER TABLE approval_actions ADD CONSTRAINT approval_actions_action_check CHECK (action IN (
  'submitted', 'approved', 'rejected', 'delegated', 'recalled', 'auto_approved',
  'record_deleted', 'record_restored', 'record_converted'
));

-- A process with finished requests is archived, so its history keeps the process name.
ALTER TABLE approval_processes ADD COLUMN deleted_at timestamptz;
DROP INDEX approval_processes_name_unique;
CREATE UNIQUE INDEX approval_processes_name_unique
  ON approval_processes (organization_id, kind, module, lower(name)) WHERE deleted_at IS NULL;
