-- A web tab shows either an address or a widget. A widget somebody shows cannot be deleted.
ALTER TABLE web_tabs ALTER COLUMN url DROP NOT NULL;
ALTER TABLE web_tabs ADD COLUMN widget_id uuid;
ALTER TABLE web_tabs ADD CONSTRAINT web_tabs_source CHECK ((url IS NULL) <> (widget_id IS NULL));
ALTER TABLE web_tabs ADD CONSTRAINT web_tabs_widget
  FOREIGN KEY (organization_id, widget_id) REFERENCES widgets (organization_id, id);
