ALTER TABLE approval_processes ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE approval_processes ADD COLUMN IF NOT EXISTS rules jsonb;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS rule_snapshot jsonb;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS open_steps integer[];
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS approved_steps integer[] NOT NULL DEFAULT '{}';
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS reopened_at_revision integer NOT NULL DEFAULT 0;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS resubmitted_from uuid;
CREATE UNIQUE INDEX IF NOT EXISTS approval_requests_resubmitted_once
  ON approval_requests (organization_id, resubmitted_from) WHERE resubmitted_from IS NOT NULL;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS decision_revision integer NOT NULL DEFAULT 0;

UPDATE approval_processes
SET rules = jsonb_build_array(jsonb_build_object(
  'id', id, 'criteria', criteria, 'steps', steps, 'flow', 'sequential',
  'approverEdit', jsonb_build_object('kind', 'all'), 'editRejected', true,
  'rejectionScope', 'all', 'onApprove', on_approve, 'onReject', on_reject, 'legacy', true
))
WHERE kind = 'approval' AND rules IS NULL;

UPDATE approval_requests r
SET rule_snapshot = (p.rules->0) || jsonb_build_object('position', 1, 'processName', p.name)
FROM approval_processes p
WHERE p.organization_id = r.organization_id AND p.id = r.process_id
  AND r.kind = 'approval' AND r.rule_snapshot IS NULL
  AND p.rules->0->>'legacy' = 'true' AND (r.record_label <> '' OR r.status = 'pending');

ALTER TABLE approval_processes DROP CONSTRAINT IF EXISTS approval_processes_rules_check;
ALTER TABLE approval_processes ADD CONSTRAINT approval_processes_rules_check CHECK (
  CASE WHEN rules IS NULL THEN true
       WHEN kind <> 'approval' OR jsonb_typeof(rules) <> 'array' THEN false
       ELSE jsonb_array_length(rules) BETWEEN 1 AND 25
         AND NOT jsonb_path_exists(rules, '$[*].steps[10]')
  END
);

CREATE OR REPLACE FUNCTION approval_process_archived() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  WITH closed AS (
    UPDATE public.approval_requests
    SET status = 'recalled', decided_at = now(), open_steps = '{}', closed_from_status = NULL
    WHERE organization_id = NEW.organization_id AND process_id = NEW.id
      AND (status = 'pending' OR closed_from_status = 'pending')
    RETURNING organization_id, id
  )
  UPDATE public.approval_request_approvers a SET state = 'skipped'
  FROM closed
  WHERE a.organization_id = closed.organization_id AND a.request_id = closed.id AND a.state = 'pending';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS approval_process_archived ON approval_processes;
CREATE TRIGGER approval_process_archived AFTER UPDATE OF deleted_at ON approval_processes
FOR EACH ROW WHEN (NEW.kind = 'approval' AND OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION approval_process_archived();

-- Erasure already blanks the record label. Clear the additional executable data in the same write.
CREATE OR REPLACE FUNCTION approval_request_clear_erased_rule() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.rule_snapshot := NULL;
  NEW.open_steps := NULL;
  NEW.closed_from_status := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS approval_request_clear_erased_rule ON approval_requests;
CREATE TRIGGER approval_request_clear_erased_rule BEFORE UPDATE OF record_label ON approval_requests
FOR EACH ROW WHEN (NEW.record_label = '')
EXECUTE FUNCTION approval_request_clear_erased_rule();

ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS approval_request_id uuid;
ALTER TABLE automation_runs DROP CONSTRAINT IF EXISTS automation_runs_source;
ALTER TABLE automation_runs ADD CONSTRAINT automation_runs_source CHECK (
  num_nonnulls(rule_id, blueprint_id, wizard_id, connected_id, approval_request_id) = 1
);
CREATE UNIQUE INDEX IF NOT EXISTS automation_runs_approval_event
  ON automation_runs (organization_id, approval_request_id, event_key)
  WHERE approval_request_id IS NOT NULL;

-- The erasure routine also blanks the run label. Drop any approval action inputs it held.
CREATE OR REPLACE FUNCTION approval_run_clear_erased_actions() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.actions := '[]'::jsonb;
  IF NEW.status = 'pending' THEN
    NEW.status := 'skipped';
    NEW.reason := 'processing_stopped';
    NEW.finished_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS approval_run_clear_erased_actions ON automation_runs;
CREATE TRIGGER approval_run_clear_erased_actions BEFORE UPDATE OF record_label ON automation_runs
FOR EACH ROW WHEN (NEW.approval_request_id IS NOT NULL AND NEW.record_label = '')
EXECUTE FUNCTION approval_run_clear_erased_actions();
