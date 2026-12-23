-- Personal data: which fields hold it, on what ground it is processed, consents and requests
-- (ADR 0038).
CREATE TABLE compliance_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  modules jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(modules) = 'array'),
  -- {"Leads": {"Phone": "normal", "Birthday": "sensitive"}}
  fields jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(fields) = 'object'),
  -- Which of these fields stay out of an export, the API and functions.
  limits jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(limits) = 'object'),
  -- Waiting time, how long a consent holds and what happens without one.
  consent jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(consent) = 'object'),
  -- The words of the public page, by language.
  forms jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(forms) = 'object'),
  revision integer NOT NULL DEFAULT 1,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The ground of processing of one record; no row means "not applicable".
CREATE TABLE compliance_records (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  record_id text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 100),
  basis text NOT NULL DEFAULT 'not_applicable' CHECK (basis IN ('not_applicable', 'consent',
    'contract', 'legal_obligation', 'vital_interests', 'public_tasks', 'legitimate_interests')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  -- Set while the record is locked for processing.
  stopped_at timestamptz,
  stopped_by text,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, module, record_id)
);

-- A consent belongs to a person, so records with one e-mail address share it. `subject` is a keyed
-- hash of the address, or module and id of a record that has none.
CREATE TABLE compliance_consents (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 250),
  status text NOT NULL CHECK (status IN ('waiting', 'obtained', 'refused')),
  -- The end of the waiting time, or of the consent itself; null means it has none.
  expires_at timestamptz,
  given_on date,
  method text CHECK (method IN ('link', 'email', 'call', 'paper')),
  channels jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(channels) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, subject)
);

CREATE TABLE compliance_history (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  -- One of the two: what happened to a record, or to the consent of a person.
  module text CHECK (length(module) BETWEEN 1 AND 100),
  record_id text CHECK (length(record_id) BETWEEN 1 AND 100),
  subject text CHECK (length(subject) BETWEEN 1 AND 250),
  kind text NOT NULL CHECK (length(kind) BETWEEN 1 AND 50),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  -- Null when the person did it on the public page.
  actor_id text,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK ((module IS NULL) = (record_id IS NULL)),
  CHECK (module IS NOT NULL OR subject IS NOT NULL)
);
CREATE INDEX compliance_history_record ON compliance_history (organization_id, module, record_id, id);
CREATE INDEX compliance_history_subject ON compliance_history (organization_id, subject, id);

CREATE TABLE compliance_requests (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  record_id text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 100),
  type text NOT NULL CHECK (type IN ('access', 'rectify', 'export', 'stop', 'delete')),
  via text NOT NULL CHECK (via IN ('manual', 'link')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_by text,
  closed_at timestamptz,
  PRIMARY KEY (organization_id, id),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
CREATE INDEX compliance_requests_record ON compliance_requests (organization_id, module, record_id);
CREATE INDEX compliance_requests_open ON compliance_requests (organization_id, created_at)
  WHERE status = 'open';
CREATE UNIQUE INDEX compliance_requests_once ON compliance_requests
  (organization_id, module, record_id, type) WHERE status = 'open';

-- A link to the public page. The token is stored nowhere: public_endpoint_keys holds its hash.
CREATE TABLE compliance_links (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN ('consent', 'request')),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  record_id text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 100),
  -- Whom it was made for: an address that changes later does not inherit the answer.
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 250),
  types jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(types) = 'array'),
  language text NOT NULL CHECK (language IN ('tr', 'en')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX compliance_links_record ON compliance_links (organization_id, module, record_id);

ALTER TABLE public_endpoint_keys DROP CONSTRAINT public_endpoint_keys_kind_check;
ALTER TABLE public_endpoint_keys
  ADD CONSTRAINT public_endpoint_keys_kind_check CHECK (kind IN ('webform', 'portal', 'compliance'));

-- That a person was erased: no name, no address, no record. The keyed hash only answers whether a
-- file that is imported holds the same address again.
CREATE TABLE compliance_erasures (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  subject text CHECK (length(subject) BETWEEN 1 AND 250),
  records integer NOT NULL CHECK (records > 0),
  erased_by text NOT NULL,
  erased_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
CREATE INDEX compliance_erasures_subject ON compliance_erasures (organization_id, subject);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['compliance_settings', 'compliance_records', 'compliance_consents',
    'compliance_history', 'compliance_requests', 'compliance_links', 'compliance_erasures'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app
      USING (organization_id = (SELECT public.current_org_id()))
      WITH CHECK (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
