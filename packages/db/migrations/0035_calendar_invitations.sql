-- Calendar invitations that used to live in process memory: the RSVP state of meetings we sent,
-- the latest request per incoming UID, and the mail messages already processed.
CREATE TABLE calendar_invitation_states (
  organization_id uuid NOT NULL,
  uid text NOT NULL CHECK (length(uid) BETWEEN 1 AND 1000),
  state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, uid)
);

CREATE TABLE calendar_incoming_invitations (
  organization_id uuid NOT NULL,
  uid text NOT NULL CHECK (length(uid) BETWEEN 1 AND 1000),
  sequence integer NOT NULL CHECK (sequence >= 0),
  request jsonb NOT NULL CHECK (jsonb_typeof(request) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, uid)
);

CREATE TABLE calendar_processed_messages (
  organization_id uuid NOT NULL,
  message_id text NOT NULL CHECK (length(message_id) BETWEEN 1 AND 1000),
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, message_id)
);

ALTER TABLE calendar_invitation_states OWNER TO crm_owner;
ALTER TABLE calendar_incoming_invitations OWNER TO crm_owner;
ALTER TABLE calendar_processed_messages OWNER TO crm_owner;
ALTER TABLE calendar_invitation_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_incoming_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_processed_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON calendar_invitation_states TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON calendar_incoming_invitations TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON calendar_processed_messages TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE ON calendar_invitation_states, calendar_incoming_invitations TO crm_app;
GRANT SELECT, INSERT ON calendar_processed_messages TO crm_app;
