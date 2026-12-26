-- Kiosk file inputs keep their uploads tied to one run until a record holds them,
-- and kiosk function actions log runs under the kiosk source without repeating a step.
ALTER TABLE record_files ADD COLUMN kiosk_run_id uuid;
CREATE INDEX record_files_kiosk_run_idx
  ON record_files (organization_id, kiosk_run_id)
  WHERE kiosk_run_id IS NOT NULL;
ALTER TABLE record_files ADD CONSTRAINT record_files_kiosk_run_fkey
  FOREIGN KEY (organization_id, kiosk_run_id)
  REFERENCES kiosk_runs (organization_id, id) ON DELETE SET NULL (kiosk_run_id);

ALTER TABLE function_runs ADD COLUMN kiosk_step_key text;
CREATE UNIQUE INDEX function_runs_kiosk_step
  ON function_runs (organization_id, kiosk_step_key)
  WHERE kiosk_step_key IS NOT NULL;
ALTER TABLE function_runs DROP CONSTRAINT function_runs_source_check;
ALTER TABLE function_runs ADD CONSTRAINT function_runs_source_check
  CHECK (source IN ('test', 'schedule', 'automation', 'button', 'circuit', 'kiosk'));
