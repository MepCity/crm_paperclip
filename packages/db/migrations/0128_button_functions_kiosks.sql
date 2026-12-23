-- A button can also run a function or open a kiosk. Like a web tab both are named without a
-- foreign key: their tables come later on a new database, and the services that delete them ask
-- first whether a button uses them.
ALTER TABLE custom_buttons
  ADD COLUMN function_id uuid,
  ADD COLUMN function_arguments jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(function_arguments) = 'array'),
  ADD COLUMN kiosk_id uuid,
  DROP CONSTRAINT custom_buttons_action_check,
  DROP CONSTRAINT custom_buttons_target_check,
  ADD CONSTRAINT custom_buttons_action_check
    CHECK (action IN ('url', 'webTab', 'function', 'kiosk')),
  ADD CONSTRAINT custom_buttons_target_check CHECK (
    (url <> '') = (action = 'url')
    AND (web_tab_id IS NOT NULL) = (action = 'webTab')
    AND (function_id IS NOT NULL) = (action = 'function')
    AND (kiosk_id IS NOT NULL) = (action = 'kiosk'));
CREATE INDEX custom_buttons_function ON custom_buttons (organization_id, function_id)
  WHERE function_id IS NOT NULL;
