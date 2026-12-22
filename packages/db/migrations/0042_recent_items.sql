-- The records each user opened last, for the "Recent Items" list of the bottom bar.
CREATE TABLE recent_items (
  organization_id uuid NOT NULL,
  user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 200),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  record_id text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 200),
  opened_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id, module, record_id)
);

ALTER TABLE recent_items OWNER TO crm_owner;
ALTER TABLE recent_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON recent_items TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON recent_items TO crm_app;
