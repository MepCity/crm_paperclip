-- Sticky notes (ADR 0058): what a person writes over the pages, for themselves only.
CREATE TABLE sticky_notes (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  user_id uuid NOT NULL,
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 60000),
  -- The words of `body`, for the list, the limit and the search when a person is erased.
  plain text NOT NULL DEFAULT '' CHECK (length(plain) <= 2000),
  color text NOT NULL CHECK (length(color) BETWEEN 1 AND 20),
  x integer NOT NULL CHECK (x BETWEEN 0 AND 10000),
  y integer NOT NULL CHECK (y BETWEEN 0 AND 10000),
  width integer NOT NULL CHECK (width BETWEEN 100 AND 2000),
  height integer NOT NULL CHECK (height BETWEEN 100 AND 2000),
  -- A minimised note leaves the pages and waits in the list of the bottom bar.
  minimized boolean NOT NULL DEFAULT false,
  -- The highest lies on top.
  z integer NOT NULL DEFAULT 1,
  remind_at timestamptz,
  -- Set when the reminder was given; `reminder_seen` when its owner looked.
  reminded_at timestamptz,
  reminder_seen boolean NOT NULL DEFAULT true,
  -- Counts the changes of the text: two windows must not overwrite each other unnoticed.
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, user_id)
    REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX sticky_notes_owner ON sticky_notes (organization_id, user_id);
ALTER TABLE sticky_notes OWNER TO crm_owner;
ALTER TABLE sticky_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sticky_notes TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON sticky_notes TO crm_app;

-- The bell also tells of the reminder of a note. Kinds that another migration added stay allowed.
DO $$
DECLARE rule text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT rule FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check';
  ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
  EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check '
    || replace(rule, 'ARRAY[', 'ARRAY[''sticky_note''::text, ');
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass AND conname = 'notifications_kind_check'))
    NOT LIKE '%sticky_note%' THEN
    RAISE EXCEPTION 'The kinds of notifications could not be extended.';
  END IF;
END $$;
