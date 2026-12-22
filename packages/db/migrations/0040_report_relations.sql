-- Modules a report joins to its own (ADR 0021). Existing reports join none.
ALTER TABLE report_definitions
  ADD COLUMN related jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(related) = 'array');
