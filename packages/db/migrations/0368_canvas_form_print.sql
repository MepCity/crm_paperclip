DO $$
DECLARE layout_constraint text;
BEGIN
  SELECT conname INTO STRICT layout_constraint
  FROM pg_constraint
  WHERE conrelid = 'canvas_designs'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%layout_id%'
    AND pg_get_constraintdef(oid) LIKE '%kind%';
  EXECUTE format('ALTER TABLE canvas_designs DROP CONSTRAINT %I', layout_constraint);
END $$;

ALTER TABLE canvas_designs
  DROP CONSTRAINT canvas_designs_kind_check,
  ADD CONSTRAINT canvas_designs_kind_check CHECK (kind IN ('detail', 'list', 'form', 'print')),
  ADD CONSTRAINT canvas_designs_layout_check
    CHECK ((kind IN ('detail', 'form')) = (layout_id IS NOT NULL));

ALTER TABLE canvas_assignments
  ADD COLUMN kind text NOT NULL DEFAULT 'detail' CHECK (kind IN ('detail', 'form')),
  DROP CONSTRAINT canvas_assignments_pkey,
  ADD PRIMARY KEY (organization_id, module, layout_id, profile_id, kind);
