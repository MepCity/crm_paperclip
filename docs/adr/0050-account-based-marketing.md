# ADR 0050 — Account-based marketing

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md),
  [ADR 0036](0036-home-pages-teamspaces-segmentation.md)

Accounts get labels by three techniques; a segment is a choice of labels. The reference screens were
not seen: what follows comes from its public help pages. What they do not say is marked "guess".

## One engine

RFM here is the count of [ADR 0036](0036-home-pages-teamspaces-segmentation.md) over the deals that were
won, limited to the accounts that take part. Settings > Segmentation keeps its own definitions and
fields; both can run side by side. `fixture/counting.ts` holds what they share: one run at a time, the
daily run, storing in parts, going on after a restart. Conditions are those of automation rules, points
for activities use the signals of scoring rules.

## Data

- No table. Entries of kind `abm` (the setup, one per organization) and `abm_segment` in the record
  store. The result is the hidden value `$abm` in the account: scores, points and the last 60 changes
  of its labels with their days.
- It is read as five read-only fields: `ABM_RFM__s`, `ABM_Firmographics__s`, `ABM_Engagement__s`,
  `ABM_Engagement_Score__s` and `ABM_Segments__s` (names, separated by commas). Views, filters, sorting,
  reports, workflow conditions and field permissions treat them like other fields. Names are looked up
  while reading, so a renamed label or a new segment needs no calculation.
- A changed label starts no workflow rule and adds no history, like a score.

## Techniques

| Technique | How |
| --- | --- |
| RFM | 1 to 2, 3, 4 or 5 points each; thresholds by hand or equal parts; up to 8 labels, the first that fits |
| Firmographics | 2 to 5 labels with conditions on fields of the account, the first that fits |
| Engagement | Points per channel in the last 1 to 365 days (90 at first, guess), at most 100 together; 5 to 10 labels (upper limit guess) |

- Channels are what the CRM knows: calls, meetings, completed tasks, campaigns, appointments, cases, and
  emails received and sent. Website visits, surveys and social media are left out: there is no real
  source for them here.
- An event counts once for an account, whether it names the account, its contacts or its deals. What is
  planned counts once it took place (guess).
- Emails count from all mailboxes, but only their number, direction and linked records are read. A copy in
  a second mailbox counts once; a link with several candidates that nobody confirmed does not count.
- A module other than Deals has no stages: each of its records is a sale and the won rate means nothing.

## Who takes part

All accounts, the 5,000 with the highest revenue won (accounts without any stay out, guess), or those that
meet conditions. Conditions on contacts and deals, which the reference also has, are left out. An account
that leaves loses its labels but remembers that it had them, for the trend.

## Segments

- An account belongs when it has one of the chosen labels in every technique with chosen labels. Always
  current; the static and the nested segments of the reference are left out, as are conditions on other
  fields. At most 50 (guess).
- A label that a segment uses can be renamed. Its ranges, conditions or place on the scale cannot change,
  it cannot be removed and its technique cannot be switched off; the error names the segments. Thresholds
  and points can change, the scale only while that leaves the ranges of such labels as they are (guess).
- The trend of accounts goes by the labels each account had on each of the last 90 days, seen with today's
  choice of labels. Deals by month are those of today's members, for 12 months.
- Actions on members: tags, tasks, contacts to a campaign, export, each with the right it needs in a list.
  One action takes at most 500 accounts, and 500 contacts for a campaign.

## Rights and totals

- `features.abm`: view the page; create, edit, delete segments. `admin.manageAbm`: the setup, recalculate,
  switch off; it opens the page too. Both are off except for administrators.
- **Every number is made of the accounts and deals the reader may open**, in lists and in totals alike. Two
  people can see different totals for one segment; a line under them says so. The reference shows all
  accounts to everybody with the right; here that would tell the revenue of accounts a person may not open.
- A hidden amount shows as "—", as do all results when deals or their stages are hidden. A hidden industry
  or place leaves out that distribution.
- The labels themselves are calculated from all records, so that they mean the same for everybody. A person
  who may see an account but not its deals learns its label and score, as with segmentation.
- Who may not see one of the five fields on the account does not open the page.

## Calculation

After saving the setup, on request, and 24 hours after the last start. It reads one moment of the store in
small parts, stores 500 accounts at a time and writes only what changed. A restart starts an unfinished
one again.

Measured with 20,000 accounts and as many deals on PostgreSQL: 2.8 s for the first run with storing,
0.1 s when nothing changed. One write and one list together took 0.11 s meanwhile (median) against
0.06 s at rest; the page of a segment takes 0.24 s.

## Menu

The page stands in the side menu after Forecasts. For people with the right the menu at the top left also
switches between CRM and this page. The reference has more applications there; none of them exists here.
