-- What a wizard's save button starts runs and is logged like the actions of a workflow rule. A run
-- belongs to a rule, a blueprint or a wizard. A deleted wizard keeps its log, so no foreign key.
ALTER TABLE automation_runs ADD COLUMN wizard_id text;
ALTER TABLE automation_runs DROP CONSTRAINT automation_runs_source;
ALTER TABLE automation_runs ADD CONSTRAINT automation_runs_source
  CHECK (num_nonnulls(rule_id, blueprint_id, wizard_id) = 1);
CREATE UNIQUE INDEX automation_runs_wizard_event ON automation_runs (organization_id, event_key)
  WHERE wizard_id IS NOT NULL;
CREATE INDEX automation_runs_wizard ON automation_runs (organization_id, wizard_id, created_at DESC)
  WHERE wizard_id IS NOT NULL;
