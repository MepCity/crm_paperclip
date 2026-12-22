-- Decisions on submissions that wait for a member (ADR 0019 §3.7). `outcome` keeps what the
-- pipeline said when the form was sent; `decision` is what a member made of it, once.
ALTER TABLE webform_submissions
  ADD COLUMN attribution jsonb,
  ADD COLUMN decision text CHECK (decision IN ('approved', 'merged', 'rejected')),
  ADD COLUMN decided_by uuid,
  ADD COLUMN decided_at timestamptz,
  ADD CONSTRAINT webform_submissions_decided_check
    CHECK ((decision IS NULL) = (decided_by IS NULL) AND (decision IS NULL) = (decided_at IS NULL));
CREATE INDEX webform_submissions_waiting_idx ON webform_submissions (organization_id, created_at)
  WHERE decision IS NULL AND payload IS NOT NULL;
