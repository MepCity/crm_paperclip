-- How a person set up a list: columns, fixed columns, widths and text wrapping of a view, and on the
-- row of the view "*" the way of showing, the filter pane and, for the module "*", the page size.
ALTER TABLE custom_view_user_state
  ADD COLUMN settings jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(settings) = 'object' AND octet_length(settings::text) <= 100000);
