-- Files of email templates: attachments, and the images shown in the body (`cid:<blob_id>`).
-- A row without a template is an upload of an editor that has not saved yet.
CREATE TABLE email_template_files (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  template_id uuid,
  blob_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  inline boolean NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, template_id) REFERENCES email_templates (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, blob_id) REFERENCES content_blobs (organization_id, id)
);
CREATE INDEX email_template_files_template_idx ON email_template_files (organization_id, template_id);
CREATE INDEX email_template_files_blob_idx ON email_template_files (organization_id, blob_id);

ALTER TABLE email_template_files OWNER TO crm_owner;
ALTER TABLE email_template_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON email_template_files TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON email_template_files TO crm_app;

-- An image that a template brought into a message is shown in its text, not listed as a file.
ALTER TABLE mail_draft_attachments ADD COLUMN inline boolean NOT NULL DEFAULT false;
CREATE INDEX mail_draft_attachments_blob_idx ON mail_draft_attachments (organization_id, blob_id);
