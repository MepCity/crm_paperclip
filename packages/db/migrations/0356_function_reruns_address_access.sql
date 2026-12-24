-- A failed run that was started again: its new run names it, once.
ALTER TABLE function_runs ADD COLUMN retry_of uuid;
CREATE UNIQUE INDEX function_runs_retry ON function_runs (organization_id, retry_of)
  WHERE retry_of IS NOT NULL;

-- The profiles that may use an address of the organization; null stands for everyone.
ALTER TABLE organization_email_addresses ADD COLUMN profile_ids jsonb
  CHECK (jsonb_typeof(profile_ids) = 'array' AND jsonb_array_length(profile_ids) > 0);
