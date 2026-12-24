-- What a reviewer said about the single fields and why a record was sent back. Null: the decision
-- is older than this column, so nobody knows; the analysis of reviews says how many those are.
ALTER TABLE approval_actions
  ADD COLUMN review_fields jsonb CHECK (jsonb_typeof(review_fields) = 'array'),
  ADD COLUMN reject_reasons text[] CHECK (
    reject_reasons <@ ARRAY['invalid_entry', 'data_insufficient', 'data_mismatch']
  );
