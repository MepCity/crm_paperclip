-- Scheduled actions and date rules wait in the durable job queue (ADR 0010) like all other timed
-- work. The keys below are those the application derives for the same work, so nothing is doubled.
INSERT INTO jobs (organization_id, kind, payload_version, payload, idempotency_key, run_at, retry_safe)
SELECT r.organization_id, 'automation_run', 1,
  jsonb_build_object('runId', r.id::text, 'moduleRef', r.module, 'recordId', r.record_id,
    'dueRef', due.ms),
  'rule-run_' || r.id || '_' || due.ms, r.due_at, true
FROM automation_runs r
JOIN organizations o ON o.id = r.organization_id
CROSS JOIN LATERAL (SELECT floor(extract(epoch FROM r.due_at) * 1000)::bigint::text AS ms) due
WHERE r.status = 'scheduled' AND r.due_at IS NOT NULL
ON CONFLICT DO NOTHING;

-- A date that had used up its attempts stays visible as a failure instead of starting again.
INSERT INTO jobs (organization_id, kind, payload_version, payload, idempotency_key, run_at, retry_safe,
  status, attempts, finished_at, last_error_code, last_error_at)
SELECT t.organization_id, 'automation_date', 1,
  jsonb_build_object('ruleId', t.payload->>'ruleId', 'moduleRef', t.payload->>'module',
    'recordId', t.payload->>'recordId', 'dueRef', due.ms),
  'rule-date_' || (t.payload->>'ruleId') || '_' || (t.payload->>'recordId') || '_' || due.ms,
  t.run_at, true,
  CASE WHEN t.attempts < 5 THEN 'queued' ELSE 'failed' END,
  CASE WHEN t.attempts < 5 THEN 0 ELSE 5 END,
  CASE WHEN t.attempts < 5 THEN NULL ELSE now() END,
  CASE WHEN t.attempts < 5 THEN NULL ELSE 'transient' END,
  CASE WHEN t.attempts < 5 THEN NULL ELSE now() END
FROM automation_timers t
JOIN organizations o ON o.id = t.organization_id
CROSS JOIN LATERAL (
  SELECT floor(extract(epoch FROM (t.payload->>'dueAt')::timestamptz) * 1000)::bigint::text AS ms
) due
WHERE t.payload ? 'ruleId'
ON CONFLICT DO NOTHING;

DROP TABLE automation_timers;

-- The origin of the automated write that moved a record in a journey. It carries the rules that
-- already ran into what the journey does later, so rules and journeys cannot start each other forever.
ALTER TABLE journey_instances ADD COLUMN cause jsonb;
