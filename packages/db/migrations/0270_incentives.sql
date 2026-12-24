-- Incentives: plans, what people earned by them, its approval and its payment (ADR 0045).
CREATE TABLE incentive_plans (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  code text NOT NULL CHECK (length(code) <= 30),
  -- Everything the wizard asks for; checked by the application.
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  from_day date NOT NULL,
  to_day date NOT NULL,
  -- Null while the plan is a draft.
  activated_at timestamptz,
  -- Set when somebody ended the plan early; that day is the last one that counts.
  ended_on date,
  -- The home currency and its decimals when the plan was activated.
  currency text,
  places integer,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK (activated_at IS NULL OR (to_day >= from_day AND currency IS NOT NULL AND places IS NOT NULL)),
  CHECK (ended_on IS NULL OR activated_at IS NOT NULL)
);
CREATE UNIQUE INDEX incentive_plans_name ON incentive_plans (organization_id, lower(name));
CREATE UNIQUE INDEX incentive_plans_code ON incentive_plans (organization_id, lower(code)) WHERE code <> '';

-- What one recipient earns by a plan from one sale, or in one period of a quota.
CREATE TABLE incentive_commissions (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  plan_id uuid NOT NULL,
  -- Another kind of recipient, such as a partner, can earn by the same rules.
  recipient_kind text NOT NULL CHECK (length(recipient_kind) BETWEEN 1 AND 20),
  recipient_id text NOT NULL CHECK (length(recipient_id) BETWEEN 1 AND 100),
  -- `record:<id>` or `period:<first day>`; the same one earns once.
  source_key text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 120),
  module text NOT NULL,
  record_id text,
  period_from date,
  period_to date,
  -- The day the sale counts for; for a period its last day.
  event_day date NOT NULL,
  base numeric(24, 6) NOT NULL,
  earned numeric(24, 6) NOT NULL,
  refused numeric(24, 6) NOT NULL DEFAULT 0,
  -- How the amount was worked out; the records and amounts that a quota counted.
  detail jsonb NOT NULL CHECK (jsonb_typeof(detail) = 'object'),
  state text NOT NULL CHECK (state IN ('collecting', 'pending', 'approved', 'rejected', 'offset')),
  -- Counts the approvals; a new amount asks for a new one.
  round integer NOT NULL DEFAULT 0,
  first_approved_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, plan_id, recipient_kind, recipient_id, source_key),
  FOREIGN KEY (organization_id, plan_id) REFERENCES incentive_plans (organization_id, id)
);
CREATE INDEX incentive_commissions_recipient
  ON incentive_commissions (organization_id, recipient_kind, recipient_id, event_day DESC);
CREATE INDEX incentive_commissions_pending
  ON incentive_commissions (organization_id, plan_id) WHERE state = 'pending';

-- A payment is a note that somebody is owed or was paid something. No money moves.
CREATE TABLE incentive_payments (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  commission_id uuid NOT NULL,
  round integer NOT NULL,
  -- Below zero when a paid incentive is taken back.
  amount numeric(24, 6) NOT NULL CHECK (amount <> 0),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'paid')),
  paid_on date,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, commission_id, round),
  FOREIGN KEY (organization_id, commission_id)
    REFERENCES incentive_commissions (organization_id, id),
  CHECK ((state = 'paid') = (paid_on IS NOT NULL))
);

-- The amounts themselves: the first one and every difference after it.
CREATE TABLE incentive_entries (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  commission_id uuid NOT NULL,
  number integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('earning', 'adjustment', 'clawback')),
  amount numeric(24, 6) NOT NULL CHECK (amount <> 0),
  -- What was sold and earned at that moment.
  base numeric(24, 6) NOT NULL,
  earned numeric(24, 6) NOT NULL,
  state text NOT NULL CHECK (state IN ('pending', 'approved', 'rejected', 'offset')),
  payment_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, commission_id, number),
  FOREIGN KEY (organization_id, commission_id)
    REFERENCES incentive_commissions (organization_id, id),
  FOREIGN KEY (organization_id, payment_id) REFERENCES incentive_payments (organization_id, id)
);

CREATE TABLE incentive_decisions (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  commission_id uuid NOT NULL,
  round integer NOT NULL,
  step integer NOT NULL,
  -- The approver of the plan, and who decided in their place.
  seat uuid NOT NULL,
  actor uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approve', 'reject', 'delegate')),
  delegate_to uuid,
  comment text NOT NULL DEFAULT '' CHECK (length(comment) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, commission_id)
    REFERENCES incentive_commissions (organization_id, id),
  CHECK ((decision = 'delegate') = (delegate_to IS NOT NULL))
);
CREATE INDEX incentive_decisions_commission
  ON incentive_decisions (organization_id, commission_id, round);
CREATE UNIQUE INDEX incentive_decisions_once
  ON incentive_decisions (organization_id, commission_id, round, step, seat)
  WHERE decision <> 'delegate';

-- Every change. The application can add to it and nothing else.
CREATE TABLE incentive_history (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  plan_id uuid NOT NULL,
  commission_id uuid,
  payment_id uuid,
  kind text NOT NULL CHECK (length(kind) BETWEEN 1 AND 40),
  -- Null when the system did it.
  actor uuid,
  data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX incentive_history_commission ON incentive_history (organization_id, commission_id, id);
CREATE INDEX incentive_history_plan ON incentive_history (organization_id, plan_id, id);

-- An amount stays what it was; only its approval and its payment move on.
CREATE FUNCTION incentive_amount_fixed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'incentive_entries' THEN
    IF (OLD.commission_id, OLD.number, OLD.kind, OLD.amount, OLD.base, OLD.earned, OLD.created_at)
      IS DISTINCT FROM
      (NEW.commission_id, NEW.number, NEW.kind, NEW.amount, NEW.base, NEW.earned, NEW.created_at)
      OR OLD.state <> 'pending'
    THEN RAISE EXCEPTION 'An entry of an incentive cannot be changed.'; END IF;
  ELSIF (OLD.commission_id, OLD.round, OLD.amount, OLD.created_at)
    IS DISTINCT FROM (NEW.commission_id, NEW.round, NEW.amount, NEW.created_at)
  THEN RAISE EXCEPTION 'The amount of a payment cannot be changed.'; END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION incentive_amount_fixed() OWNER TO crm_owner;
CREATE TRIGGER incentive_entries_fixed BEFORE UPDATE ON incentive_entries
  FOR EACH ROW EXECUTE FUNCTION incentive_amount_fixed();
CREATE TRIGGER incentive_payments_fixed BEFORE UPDATE ON incentive_payments
  FOR EACH ROW EXECUTE FUNCTION incentive_amount_fixed();

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'mention', 'post_comment', 'post_like', 'followed_update', 'approval_assigned',
  'approval_decided', 'review_assigned', 'review_decided', 'webform_submission', 'workflow_rule',
  'journey_notification', 'activity_reminder', 'data_backup', 'signal', 'incentive_approval'
));

DO $$
DECLARE entry record;
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    ('incentive_plans', 'SELECT, INSERT, UPDATE, DELETE'),
    ('incentive_commissions', 'SELECT, INSERT, UPDATE'),
    ('incentive_payments', 'SELECT, INSERT, UPDATE'),
    ('incentive_entries', 'SELECT, INSERT, UPDATE'),
    ('incentive_decisions', 'SELECT, INSERT'),
    ('incentive_history', 'SELECT, INSERT')
  ) AS t (name, rights) LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', entry.name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', entry.name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', entry.name);
    EXECUTE format('GRANT %s ON %I TO crm_app', entry.rights, entry.name);
  END LOOP;
END $$;
