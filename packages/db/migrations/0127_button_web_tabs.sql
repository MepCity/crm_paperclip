-- A button can also open a web tab. The tab is named without a foreign key: a button whose tab
-- was deleted stays in the settings, and nobody is offered it until another tab is chosen.
ALTER TABLE custom_buttons
  ADD COLUMN web_tab_id uuid,
  DROP CONSTRAINT custom_buttons_action_check,
  DROP CONSTRAINT custom_buttons_url_check,
  ADD CONSTRAINT custom_buttons_action_check CHECK (action IN ('url', 'webTab')),
  ADD CONSTRAINT custom_buttons_url_check CHECK (length(url) <= 3000),
  ADD CONSTRAINT custom_buttons_target_check
    CHECK (CASE action WHEN 'url' THEN url <> '' AND web_tab_id IS NULL
      ELSE url = '' AND web_tab_id IS NOT NULL END);
