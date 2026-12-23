-- The actions that follow a blueprint transition run like those of a workflow rule and share the
-- log. A run belongs to a rule or to a blueprint; blueprints live in the record state, so their
-- id has no foreign key.
ALTER TABLE automation_runs ALTER COLUMN rule_id DROP NOT NULL;
ALTER TABLE automation_runs ADD COLUMN blueprint_id text;
ALTER TABLE automation_runs ADD CONSTRAINT automation_runs_source
  CHECK ((rule_id IS NULL) <> (blueprint_id IS NULL));
-- One run per transition, however often its write is delivered.
CREATE UNIQUE INDEX automation_runs_blueprint_event ON automation_runs (organization_id, event_key)
  WHERE blueprint_id IS NOT NULL;
CREATE INDEX automation_runs_blueprint ON automation_runs (organization_id, blueprint_id, created_at DESC)
  WHERE blueprint_id IS NOT NULL;
