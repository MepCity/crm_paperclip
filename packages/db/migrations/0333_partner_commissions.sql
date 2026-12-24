-- Partner companies earn by incentive plans (ADR 0057). Plans, amounts, approvals and payments stay
-- in the tables of incentives; this adds what tells which company earned on which day.

-- The tier itself beside its name: a commission asks for the tier a partner had on a day, and names
-- can change afterwards.
ALTER TABLE partner_membership_events
  ADD COLUMN from_tier_id uuid,
  ADD COLUMN to_tier_id uuid;
UPDATE partner_membership_events e SET
  from_tier_id = (SELECT (t->>'id')::uuid FROM partner_programs p, jsonb_array_elements(p.tiers) t
    WHERE p.organization_id = e.organization_id AND p.id = e.program_id
      AND t->>'name' = e.from_tier LIMIT 1),
  to_tier_id = (SELECT (t->>'id')::uuid FROM partner_programs p, jsonb_array_elements(p.tiers) t
    WHERE p.organization_id = e.organization_id AND p.id = e.program_id
      AND t->>'name' = e.to_tier LIMIT 1);
-- The newest tier of a company that is in a program is known for certain.
UPDATE partner_membership_events e SET to_tier_id = m.tier_id
FROM partner_memberships m
WHERE m.organization_id = e.organization_id AND m.company_id = e.company_id
  AND m.program_id = e.program_id
  AND e.id = (SELECT l.id FROM partner_membership_events l
    WHERE l.organization_id = e.organization_id AND l.company_id = e.company_id
      AND l.program_id = e.program_id AND l.kind IN ('added', 'raised', 'lowered', 'kept')
    ORDER BY l.at DESC, l.id DESC LIMIT 1);

-- Which company took over which by a merge: what the one earned belongs to the other.
CREATE TABLE partner_company_merges (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  company_id text NOT NULL CHECK (length(company_id) BETWEEN 1 AND 64),
  into_company_id text NOT NULL CHECK (length(into_company_id) BETWEEN 1 AND 64),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, company_id),
  CHECK (company_id <> into_company_id)
);
ALTER TABLE partner_company_merges OWNER TO crm_owner;
ALTER TABLE partner_company_merges ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON partner_company_merges TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE ON partner_company_merges TO crm_app;
