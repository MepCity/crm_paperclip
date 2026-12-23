-- Times a member marked as unavailable in the calendar; every member of the organization sees them.
CREATE TABLE calendar_unavailability (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  comments text NOT NULL DEFAULT '' CHECK (length(comments) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK (ends_at > starts_at)
);
--> statement-breakpoint
CREATE INDEX calendar_unavailability_range ON calendar_unavailability (organization_id, starts_at);
--> statement-breakpoint
ALTER TABLE calendar_unavailability OWNER TO crm_owner;
--> statement-breakpoint
ALTER TABLE calendar_unavailability ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON calendar_unavailability TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON calendar_unavailability TO crm_app;
