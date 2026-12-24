-- E-mails that an earlier merge left on a merged lead, contact, account or other record go to the
-- record that stayed. The recycle bin and the history of the record that stayed name the same merge;
-- a record that was restored is in neither pair any more and keeps its e-mails. A record that stayed
-- may have been merged itself later, so the way is followed to its end. Nothing is known about the
-- values inside of `data`, and a loop for each entry would take minutes in a large history.
SET LOCAL enable_nestloop = off;
WITH RECURSIVE merged AS (
  SELECT DISTINCT ON (gone.organization_id, gone.data -> 'entry' ->> 'module',
      gone.data -> 'entry' ->> 'recordId')
    gone.organization_id,
    gone.data -> 'entry' ->> 'module' AS module,
    gone.data -> 'entry' ->> 'recordId' AS record_id,
    kept.data -> 'stream' ->> 'recordId' AS master_id
  FROM record_store_entries gone
  JOIN record_store_entries kept
    ON kept.organization_id = gone.organization_id
    AND kept.kind = 'history'
    AND kept.data ->> 'kind' = 'records_merged'
    AND kept.data ->> 'mechanism' = 'merge'
    AND kept.data ->> 'operationId' = gone.data ->> 'operationId'
    AND kept.data -> 'stream' ->> 'module' = gone.data -> 'entry' ->> 'module'
    AND kept.data -> 'stream' ->> 'recordId' <> gone.data -> 'entry' ->> 'recordId'
  WHERE gone.kind = 'deletion'
  ORDER BY 1, 2, 3
), way AS (
  SELECT organization_id, module, record_id, master_id, 1 AS steps FROM merged
  UNION ALL
  SELECT way.organization_id, way.module, way.record_id, next.master_id, way.steps + 1
  FROM way JOIN merged next
    ON next.organization_id = way.organization_id
    AND next.module = way.module
    AND next.record_id = way.master_id
  WHERE way.steps < 50
), target AS (
  SELECT DISTINCT ON (organization_id, module, record_id)
    organization_id, lower(module) AS module, record_id, master_id
  FROM way ORDER BY organization_id, module, record_id, steps DESC
), moved AS (
  INSERT INTO mail_links (organization_id, message_id, module, record_id, source, ambiguous)
  SELECT l.organization_id, l.message_id, l.module, t.master_id, l.source, l.ambiguous
  FROM mail_links l JOIN target t USING (organization_id, module, record_id)
  ON CONFLICT DO NOTHING
)
DELETE FROM mail_links l USING target t
WHERE l.organization_id = t.organization_id AND l.module = t.module AND l.record_id = t.record_id;
SET LOCAL enable_nestloop = on;

-- An import stores its rows in parts, so that other people get their turn in between. While it is
-- under way, what is left to do and how far it got are kept: whoever finds it interrupted goes on
-- from there. `previous` counts when the last part was undone. `attempt` counts those who went on;
-- only the last of them may store anything.
ALTER TABLE transfer_imports
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS progress jsonb,
  ADD COLUMN IF NOT EXISTS previous jsonb,
  ADD COLUMN IF NOT EXISTS attempt integer NOT NULL DEFAULT 0;

-- An import that could not go on ends with the rows it stored.
DO $$
DECLARE allowed text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT allowed FROM pg_constraint
    WHERE conrelid = 'transfer_imports'::regclass AND conname = 'transfer_imports_code_check';
  IF allowed NOT LIKE '%incomplete%' THEN
    ALTER TABLE transfer_imports DROP CONSTRAINT transfer_imports_code_check;
    EXECUTE 'ALTER TABLE transfer_imports ADD CONSTRAINT transfer_imports_code_check '
      || replace(allowed, 'ARRAY[', 'ARRAY[''incomplete''::text, ');
  END IF;
END $$;
