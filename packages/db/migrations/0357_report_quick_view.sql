ALTER TABLE report_definitions
  ADD COLUMN quick_view_id text CHECK (length(quick_view_id) BETWEEN 1 AND 255);
