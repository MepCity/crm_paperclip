-- Unsubscribe links of e-mails and the addresses that asked for no more mail (ADR 0051).
-- The ready link has no row: it is the same for every organization and nobody can change it.
CREATE TABLE unsubscribe_links (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  -- Null: the page of the application. Otherwise a page of the organization that shows our form.
  page_url text CHECK (length(page_url) <= 2000),
  -- Null: a message is shown after the opt-out. Otherwise the person is sent there.
  redirect_url text CHECK (length(redirect_url) <= 2000),
  -- Empty: the ready text, in the language of the visitor.
  page_text text NOT NULL DEFAULT '' CHECK (length(page_text) <= 2000),
  done_text text NOT NULL DEFAULT '' CHECK (length(done_text) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  modified_by uuid NOT NULL,
  modified_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY (organization_id, id)
);
CREATE UNIQUE INDEX unsubscribe_links_name ON unsubscribe_links (organization_id, lower(name));

-- Only a keyed hash of the address, so an erased person stays out without being known here.
CREATE TABLE mail_opt_outs (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
  mode text NOT NULL CHECK (mode IN ('link', 'manual')),
  link_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, subject)
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['unsubscribe_links', 'mail_opt_outs'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
