ALTER TABLE widgets DROP CONSTRAINT widgets_type_check;
ALTER TABLE widgets ADD CONSTRAINT widgets_type_check
  CHECK (type IN ('web_tab', 'related_list', 'button', 'home', 'wizard', 'blueprint'));

ALTER TABLE web_tabs DROP CONSTRAINT web_tabs_source;
ALTER TABLE web_tabs ADD COLUMN component_id uuid;
ALTER TABLE web_tabs ADD COLUMN component_arguments jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(component_arguments) = 'object');
ALTER TABLE web_tabs ADD CONSTRAINT web_tabs_source
  CHECK (num_nonnulls(url, widget_id, component_id) = 1);
ALTER TABLE web_tabs ADD CONSTRAINT web_tabs_component FOREIGN KEY (organization_id, component_id)
  REFERENCES ui_components (organization_id, id) DEFERRABLE INITIALLY DEFERRED;
