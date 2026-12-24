-- Which views of a module a person keeps as tabs, in which order, which ones they closed last, and
-- the order they gave the rows of a view. All of it follows them to another device.
ALTER TABLE custom_view_user_state
  ADD COLUMN tab text CHECK (tab IN ('pinned', 'open', 'closed')),
  ADD COLUMN tab_at timestamptz,
  ADD COLUMN sort text CHECK (length(sort) BETWEEN 1 AND 150),
  -- Of the module as a whole, on the row of the view "*": a dropdown stands in for the tabs.
  ADD COLUMN as_dropdown boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT custom_view_user_state_tab CHECK ((tab IS NULL) = (tab_at IS NULL));
