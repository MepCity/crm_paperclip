ALTER TABLE public_endpoint_keys DROP CONSTRAINT public_endpoint_keys_kind_check;
ALTER TABLE public_endpoint_keys ADD CONSTRAINT public_endpoint_keys_kind_check
  CHECK (kind IN ('webform', 'portal', 'compliance', 'calendar_booking'));

CREATE TABLE calendar_booking_forms (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT uuidv7(),
  created_by uuid NOT NULL REFERENCES users(id),
  updated_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  active boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  config jsonb NOT NULL,
  PRIMARY KEY (organization_id, id)
);

CREATE TABLE calendar_bookings (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  form_id uuid NOT NULL,
  host_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  record_module text NOT NULL CHECK (record_module IN ('Events', 'Calls', 'Appointments__s')),
  record_id text NOT NULL,
  parent_module text,
  parent_id text,
  email text NOT NULL,
  phone text NOT NULL,
  token_hash text NOT NULL,
  cancelled_at timestamptz,
  buffer_before int NOT NULL,
  buffer_after int NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, form_id) REFERENCES calendar_booking_forms(organization_id, id) ON DELETE CASCADE,
  UNIQUE (organization_id, token_hash),
  UNIQUE (organization_id, record_module, record_id),
  CHECK (ends_at > starts_at)
);

CREATE INDEX calendar_bookings_form_idx ON calendar_bookings (organization_id, form_id, starts_at);
CREATE INDEX calendar_bookings_booker_idx ON calendar_bookings (organization_id, email, form_id, phone);
CREATE INDEX calendar_bookings_host_idx ON calendar_bookings (organization_id, host_id, starts_at);

CREATE TABLE calendar_booking_daily (
  organization_id uuid NOT NULL,
  form_id uuid NOT NULL,
  day date NOT NULL,
  visits int NOT NULL DEFAULT 0,
  booked int NOT NULL DEFAULT 0,
  rescheduled int NOT NULL DEFAULT 0,
  cancelled int NOT NULL DEFAULT 0,
  PRIMARY KEY (organization_id, form_id, day),
  FOREIGN KEY (organization_id, form_id) REFERENCES calendar_booking_forms(organization_id, id) ON DELETE CASCADE
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['calendar_booking_forms', 'calendar_bookings', 'calendar_booking_daily'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO crm_owner', name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO crm_app USING
      (organization_id = (SELECT public.current_org_id())) WITH CHECK
      (organization_id = (SELECT public.current_org_id()))', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', name);
  END LOOP;
END $$;
