-- Work queues people make. A queue view holds an ordered list of queues; each queue names a module
-- and one of its list views. `is_home` marks a person's own "My Workqueue", which nobody else sees.
CREATE TABLE work_queue_views (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  created_by text NOT NULL,
  is_home boolean NOT NULL DEFAULT false,
  name text NOT NULL CHECK (length(name) <= 100),
  access text NOT NULL CHECK (access IN ('only_me', 'everyone', 'selected')),
  shared_users jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(shared_users) = 'array'),
  shared_roles jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(shared_roles) = 'array'),
  queues jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(queues) = 'array'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK (is_home OR length(btrim(name)) > 0),
  CHECK (NOT is_home OR access = 'only_me')
);
CREATE UNIQUE INDEX work_queue_views_home
  ON work_queue_views (organization_id, created_by) WHERE is_home;

-- What each person chose: the queue view and queue they opened last, their own order of the queue
-- views, and what they hide. Ids are text because ready-made queues have fixed names.
CREATE TABLE work_queue_preferences (
  organization_id uuid NOT NULL,
  user_id text NOT NULL,
  current_view text CHECK (length(current_view) <= 100),
  current_queue text CHECK (length(current_queue) <= 100),
  view_order jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(view_order) = 'array'),
  hidden_views jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(hidden_views) = 'array'),
  hidden_queues jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(hidden_queues) = 'array'),
  PRIMARY KEY (organization_id, user_id)
);

ALTER TABLE work_queue_views OWNER TO crm_owner;
ALTER TABLE work_queue_preferences OWNER TO crm_owner;
ALTER TABLE work_queue_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_queue_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON work_queue_views TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON work_queue_preferences TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON work_queue_views TO crm_app;
GRANT SELECT, INSERT, UPDATE ON work_queue_preferences TO crm_app;
