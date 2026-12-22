-- Email templates and compose drafts. Nothing here sends mail.
CREATE TABLE email_template_folders (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX email_template_folders_name ON email_template_folders (organization_id, created_by, lower(name));

CREATE TABLE email_templates (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  subject text NOT NULL DEFAULT '' CHECK (length(subject) <= 998),
  body_html text NOT NULL DEFAULT '',
  -- A draft is visible to its creator only, whatever its sharing says.
  status text NOT NULL CHECK (status IN ('draft', 'active')),
  visibility text NOT NULL CHECK (visibility IN ('private', 'shared', 'public')),
  folder_id uuid,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  modified_by uuid NOT NULL,
  modified_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, folder_id) REFERENCES email_template_folders (organization_id, id)
);
CREATE INDEX email_templates_module_idx ON email_templates (organization_id, module);

CREATE TABLE email_template_shares (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  template_id uuid NOT NULL,
  user_id uuid,
  role_id uuid,
  PRIMARY KEY (organization_id, id),
  CHECK ((user_id IS NULL) <> (role_id IS NULL)),
  FOREIGN KEY (organization_id, template_id) REFERENCES email_templates (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, role_id) REFERENCES access_roles (organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX email_template_shares_user ON email_template_shares (organization_id, template_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX email_template_shares_role ON email_template_shares (organization_id, template_id, role_id) WHERE role_id IS NOT NULL;

CREATE TABLE email_template_favorites (
  organization_id uuid NOT NULL,
  template_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (organization_id, template_id, user_id),
  FOREIGN KEY (organization_id, template_id) REFERENCES email_templates (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);

-- Personal: only the author can see a draft. The id comes from the compose window, so a repeated
-- save never creates a second draft.
CREATE TABLE mail_drafts (
  organization_id uuid NOT NULL,
  id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  to_text text NOT NULL DEFAULT '',
  cc_text text NOT NULL DEFAULT '',
  bcc_text text NOT NULL DEFAULT '',
  subject text NOT NULL DEFAULT '' CHECK (length(subject) <= 998),
  body_html text NOT NULL DEFAULT '',
  record_module text,
  record_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK ((record_module IS NULL) = (record_id IS NULL)),
  FOREIGN KEY (organization_id, owner_user_id) REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX mail_drafts_owner_idx ON mail_drafts (organization_id, owner_user_id, updated_at DESC);

CREATE TABLE mail_draft_attachments (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  draft_id uuid NOT NULL,
  blob_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, draft_id) REFERENCES mail_drafts (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, blob_id) REFERENCES content_blobs (organization_id, id)
);
CREATE INDEX mail_draft_attachments_draft_idx ON mail_draft_attachments (organization_id, draft_id);

ALTER TABLE email_template_folders OWNER TO crm_owner;
ALTER TABLE email_templates OWNER TO crm_owner;
ALTER TABLE email_template_shares OWNER TO crm_owner;
ALTER TABLE email_template_favorites OWNER TO crm_owner;
ALTER TABLE mail_drafts OWNER TO crm_owner;
ALTER TABLE mail_draft_attachments OWNER TO crm_owner;

ALTER TABLE email_template_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_template_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_template_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_draft_attachments ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON email_template_folders TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON email_templates TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON email_template_shares TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON email_template_favorites TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON mail_drafts TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON mail_draft_attachments TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON email_template_folders TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON email_templates TO crm_app;
GRANT SELECT, INSERT, DELETE ON email_template_shares TO crm_app;
GRANT SELECT, INSERT, DELETE ON email_template_favorites TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON mail_drafts TO crm_app;
GRANT SELECT, INSERT, DELETE ON mail_draft_attachments TO crm_app;
