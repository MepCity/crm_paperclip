-- What each user chose for a view of a module: favourite, own default and when it was last used.
-- `view_id` is text because the ready-made views have fixed names instead of generated ids.
CREATE TABLE custom_view_user_state (
  organization_id uuid NOT NULL,
  user_id text NOT NULL,
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  view_id text NOT NULL CHECK (length(view_id) BETWEEN 1 AND 100),
  favorite boolean NOT NULL DEFAULT false,
  is_default boolean NOT NULL DEFAULT false,
  last_used_at timestamptz,
  PRIMARY KEY (organization_id, user_id, module, view_id)
);
CREATE UNIQUE INDEX custom_view_user_state_default
  ON custom_view_user_state (organization_id, user_id, module) WHERE is_default;

ALTER TABLE custom_view_user_state OWNER TO crm_owner;
ALTER TABLE custom_view_user_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON custom_view_user_state TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE ON custom_view_user_state TO crm_app;
