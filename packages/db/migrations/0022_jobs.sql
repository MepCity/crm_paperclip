-- Durable job queue (ADR 0010). A row is the envelope of one unit of due work: opaque ids only.
CREATE TABLE jobs (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  kind text NOT NULL CHECK (kind ~ '^[A-Za-z0-9_-]{1,128}$'),
  payload_version int NOT NULL CHECK (payload_version > 0),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{1,128}$'),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  run_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts int NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 100),
  retry_safe boolean NOT NULL,
  locked_by text,
  lease_token uuid,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  last_error_code text,
  last_error_at timestamptz,
  -- Set once the domain row that asked for the work shows the failure.
  settled_at timestamptz,
  PRIMARY KEY (organization_id, id),
  CHECK (
    (status = 'running') = (locked_by IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX jobs_idempotency_idx ON jobs (organization_id, kind, idempotency_key);
CREATE INDEX jobs_due_idx ON jobs (run_at, organization_id, id) WHERE status = 'queued';
CREATE INDEX jobs_lease_idx ON jobs (lease_expires_at) WHERE status = 'running';
CREATE INDEX jobs_unsettled_idx ON jobs (finished_at) WHERE status = 'failed' AND settled_at IS NULL;
CREATE INDEX jobs_finished_idx ON jobs (organization_id, finished_at) WHERE finished_at IS NOT NULL;

ALTER TABLE jobs OWNER TO crm_owner;
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON jobs TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON jobs TO crm_app;

-- Claiming crosses organizations, which row security forbids to crm_app. These three functions are
-- the only exception: they return or change queue columns, never domain data. `p_now` is the
-- worker's clock; NULL means database time.
CREATE FUNCTION jobs_claim(
  p_worker text, p_limit int, p_lease_ms int, p_per_organization int, p_now timestamptz DEFAULT NULL
) RETURNS SETOF jobs
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  WITH clock AS (SELECT coalesce(p_now, clock_timestamp()) AS at),
  busy AS (
    SELECT organization_id, count(*) AS running FROM public.jobs
    WHERE status = 'running' GROUP BY organization_id
  ),
  -- A bounded share per organization, so one busy organization cannot starve the others.
  ranked AS (
    SELECT j.organization_id, j.id, j.run_at,
      row_number() OVER (PARTITION BY j.organization_id ORDER BY j.run_at, j.id)
        + coalesce(b.running, 0) AS place
    FROM public.jobs j CROSS JOIN clock LEFT JOIN busy b USING (organization_id)
    WHERE j.status = 'queued' AND j.run_at <= clock.at
  ),
  due AS (
    SELECT j.organization_id, j.id
    FROM public.jobs j JOIN ranked r USING (organization_id, id)
    WHERE r.place <= p_per_organization AND j.status = 'queued'
    ORDER BY r.run_at, j.id
    LIMIT least(greatest(p_limit, 0), 100)
    FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE public.jobs j SET
    status = 'running', attempts = j.attempts + 1, locked_by = p_worker,
    lease_token = gen_random_uuid(),
    lease_expires_at = clock.at + make_interval(secs => least(greatest(p_lease_ms, 1), 300000) / 1000.0),
    updated_at = clock.at
  FROM due, clock
  WHERE j.organization_id = due.organization_id AND j.id = due.id
  RETURNING j.*;
$$;

-- A worker that died keeps its lease until it expires. Work that can be replayed goes back to the
-- queue with backoff; exhausted or non-replayable work fails.
CREATE FUNCTION jobs_recover_expired(p_limit int, p_now timestamptz DEFAULT NULL) RETURNS int
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  WITH clock AS (SELECT coalesce(p_now, clock_timestamp()) AS at),
  expired AS (
    SELECT j.organization_id, j.id, j.retry_safe AND j.attempts < j.max_attempts AS again
    FROM public.jobs j CROSS JOIN clock
    WHERE j.status = 'running' AND j.lease_expires_at <= clock.at
    ORDER BY j.lease_expires_at
    LIMIT least(greatest(p_limit, 0), 100)
    FOR UPDATE OF j SKIP LOCKED
  ),
  changed AS (
    UPDATE public.jobs j SET
      status = CASE WHEN expired.again THEN 'queued' ELSE 'failed' END,
      run_at = CASE WHEN expired.again
        THEN clock.at + make_interval(secs => random() * least(900, 5 * power(2, least(j.attempts - 1, 30))))
        ELSE j.run_at END,
      finished_at = CASE WHEN expired.again THEN NULL ELSE clock.at END,
      last_error_code = CASE WHEN j.retry_safe THEN 'lease_expired' ELSE 'delivery_unknown' END,
      last_error_at = clock.at, updated_at = clock.at,
      locked_by = NULL, lease_token = NULL, lease_expires_at = NULL
    FROM expired, clock
    WHERE j.organization_id = expired.organization_id AND j.id = expired.id
    RETURNING 1
  )
  SELECT count(*)::int FROM changed;
$$;

CREATE FUNCTION jobs_unsettled_failures(p_limit int) RETURNS SETOF jobs
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT * FROM public.jobs WHERE status = 'failed' AND settled_at IS NULL
  ORDER BY finished_at LIMIT least(greatest(p_limit, 0), 100);
$$;

ALTER FUNCTION jobs_claim(text, int, int, int, timestamptz) OWNER TO crm_owner;
ALTER FUNCTION jobs_recover_expired(int, timestamptz) OWNER TO crm_owner;
ALTER FUNCTION jobs_unsettled_failures(int) OWNER TO crm_owner;
REVOKE ALL ON FUNCTION jobs_claim(text, int, int, int, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION jobs_recover_expired(int, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION jobs_unsettled_failures(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION jobs_claim(text, int, int, int, timestamptz) TO crm_app;
GRANT EXECUTE ON FUNCTION jobs_recover_expired(int, timestamptz) TO crm_app;
GRANT EXECUTE ON FUNCTION jobs_unsettled_failures(int) TO crm_app;

-- The journey's "notify user" action and activity reminders write notifications of these kinds.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'mention', 'post_comment', 'post_like', 'followed_update', 'approval_assigned',
  'approval_decided', 'review_assigned', 'review_decided',
  'journey_notification', 'activity_reminder'
));

-- The task or call a step made, so that reports can count what was completed.
ALTER TABLE cadence_step_runs ADD COLUMN created_module text;
ALTER TABLE cadence_step_runs ADD COLUMN created_record_id text;
