-- Shifts inside the business hours, and holidays in named lists. The holidays there are go into one
-- list; a null name is shown as the default name in the reader's language.
ALTER TABLE organizations
  ADD COLUMN shifts jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(shifts) = 'array'),
  ADD COLUMN holiday_lists jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(holiday_lists) = 'array');

UPDATE organizations org
SET holiday_lists = jsonb_build_array(jsonb_build_object('id', made.id, 'name', NULL)),
    holidays = (SELECT jsonb_agg(day || jsonb_build_object('listId', made.id) ORDER BY place)
                FROM jsonb_array_elements(org.holidays) WITH ORDINALITY AS item(day, place))
FROM (SELECT id AS org_id, gen_random_uuid() AS id FROM organizations) made
WHERE made.org_id = org.id AND jsonb_array_length(org.holidays) > 0;
