-- How a person wants names shown and sorted, and distances measured. Null is the usual choice.
ALTER TABLE users
  ADD COLUMN name_order text CHECK (name_order IN (
    'salutation-first-last', 'salutation-last-first', 'first-salutation-last',
    'first-last-salutation', 'last-salutation-first', 'last-first-salutation'
  )),
  ADD COLUMN name_sort text CHECK (name_sort IN ('first-last', 'last-first')),
  ADD COLUMN distance_unit text CHECK (distance_unit IN ('mi', 'km')),
  -- The font a person writes new e-mails in.
  ADD COLUMN mail_font text CHECK (length(mail_font) <= 40),
  ADD COLUMN mail_font_size smallint CHECK (mail_font_size BETWEEN 6 AND 72);

-- The e-mail template every organization starts with; new ones get it when they are made.
INSERT INTO email_templates
  (organization_id, module, name, subject, body_html, status, visibility, created_by, modified_by)
SELECT m.organization_id, 'Deals', 'Big Deal Alert', 'Big deal: ${Deals.Deal_Name}',
  '<p>A big deal needs your attention.</p><p>Deal: ${Deals.Deal_Name}<br>Account: ${Deals.Account_Name}<br>Amount: ${Deals.Amount}<br>Stage: ${Deals.Stage}<br>Closing date: ${Deals.Closing_Date}<br>Owner: ${Deals.Owner}</p>',
  'active', 'public', m.user_id, m.user_id
FROM (
  SELECT DISTINCT ON (organization_id) organization_id, user_id FROM memberships
  -- A template of its own in a sandbox would look like a change made there.
  WHERE organization_id NOT IN (SELECT id FROM organizations WHERE sandbox_of IS NOT NULL)
  ORDER BY organization_id, role, created_at, user_id
) m
WHERE NOT EXISTS (
  SELECT 1 FROM email_templates t
  WHERE t.organization_id = m.organization_id AND t.name = 'Big Deal Alert'
);
