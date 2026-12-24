# ADR 0049 — Team selling and deal splits

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md),
  [ADR 0040](0040-territories.md)

Several people sell a deal together: each has a role, access to the deal and, with splits, a share
of the credit. Off until somebody with `admin.moduleCustomization` sets it up; while it is off,
nothing is different for anybody. The setup screens of the reference were not seen; this follows its
public help. What neither shows nor documents is marked "guess".

## What is stored

- No new tables. The setup (`deal_team_settings`) and the preferred team of each person
  (`preferred_deal_team`) are entries of the record store. A deal keeps its members in the hidden
  value `$team`: person, role, access, revenue share, overlay share, and who added them when.
- A deal is read with the read-only list `Deal_Team__s`, one row per person and split, the owner
  first. No new field can have that name: `records/reserved-names.ts` lists what the server uses.
  An organization that had such a field before keeps it, and team selling does not start beside it.
  It exists only while the feature is on. Reports join it like any list in a record; exports, views
  and field permissions treat it like one. Nobody can write it: input for it is ignored or refused.
- Amounts are never stored. They follow from the amount, the currency and the shares each time a
  deal is read, so they cannot lag behind a change of the amount.
- The setup asks for a layout as the reference does. Every module has one layout here (ADR 0026), so
  its id is stored and has to be there, and nothing depends on it yet.
- Switching off hides the field and ends the access, and keeps all of it for the next time.
- Roles are added, renamed, ordered and deactivated. A saved one is never deleted (guess), because
  deals name it. At most 50 roles, 50 members of a deal and 50 people in a preferred team (guess).

## Who sees what

One place decides, as before: `recordLevel` in `packages/core/src/access/evaluate.ts`, asked through
the checker of the record service. A record gets the highest of owner, role, sharing, territory and
team membership. The profile still limits all of it.

| Person | Deal | Notes, files, history, stage history, contact roles | Account, contact, activities, quotes |
|---|---|---|---|
| Member, read | read | read | their own rights (guess) |
| Member, read and write | read and write, never delete (guess) | as the deal | their own rights (guess) |
| Former member, outsider | nothing | nothing | their own rights |

- The help says nothing about the owner, so membership alone never changes whose the deal is (guess):
  no other owner, no merge and no use as the target of a conversion, on any path. Whoever has read
  and write by role, sharing or territory as well may do it. Automation acts for nobody and may too.
- Somebody removed from the organization keeps their shares and loses the access for good: invited
  again they are shown with "No Access" until a colleague chooses one (guess). `deal_team_left` holds
  the moment, so deals in the recycle bin are covered as well. The same commit takes the person out of
  every territory (ADR 0040) and every project, deleted ones included (ADR 0044).

- Membership is part of the deal and is read with it, so no snapshot of rights holds it: adding or
  removing somebody counts from that commit on, in lists, search, reports, queries, API and exports.
  `apps/web/src/lib/deal-team-access.int.test.ts` asks every way for every kind of person.
- Changing a team needs the profile permission `manageDealTeam` ("Manage Deal Team", on for every
  profile that does not say otherwise; guess for custom ones), editing deals, the right to share this
  deal (full access of one's own and the Share permission, ADR 0054), and a deal that is not locked or
  in approval. A place in the team or a shared deal is not enough: whoever got the deal from somebody
  else would let people in who stay when that ends. While everybody may change deals, read and write
  are enough. It is an edit of the deal: rules run,
  `Modified_Time` moves and the history says who joined, changed or left.
- Whoever may not see the amount sees members without amounts and cannot enter one. Whoever may not
  see the list or the owner does not see the team or the owner's row. Without the right to see the
  owner, the list of people to add names them all, and adding the owner is refused without a reason.

## Splits

- Revenue divides the amount: the members have at most 100 % together and the owner has what is left
  (guess: the reference does not say whose the rest is). Overlay is credit on top, at most 1000 %
  together, as a percentage or a fixed amount. Fixed amounts do not count towards the 1000 % (guess).
- A share of the revenue entered as an amount is kept as its percentage, cut to 12 decimals. It
  follows later changes of the amount like any other (guess); fixed overlay amounts stay.
- A new member starts with the percentage of their role, or with what is left. Members that were
  there before a split was switched on go to that split, with both to revenue.
- Arithmetic is decimal. Shares are rounded half up to the decimals of the currency of the deal; the
  owner takes the rest, so the revenue shares are always exactly the amount. When members have all
  of it, missing or surplus units go to the shares with the largest rounding error, the later one
  on a tie (guess).

## Change of owner

Not documented (guess). The dialog of the list asks whether the team stays; it stays when nobody is
asked, as on the record page, in the API and in automation. The owner has a row of their own, so a
member who becomes the owner leaves the team and their share is the owner's.

## Forecasts and reports

- Forecasts count for the owner, the revenue split or the overlay split; one choice for all of them.
  Everybody counts with their share. A deal counts once in every total, however many people of that
  row share it; `Figure.ids` holds the deals for that and never leaves the server.
- Somebody can see a share of a deal they may not open, for example of a person below them. The share
  counts and its row shows the category and the value alone, also after the period (guess).
- With expected revenue, a fixed overlay amount counts by the probability of the deal (guess).
- Forecasts by quantity count deals, which are their owner's. Another choice ends the running revenue
  forecasts after a question, like every other change of the basis.
- A split that forecasts use cannot be switched off before another basis is chosen (guess).
- Ready-made reports: deals by team member and revenue split by team member, shown while the
  feature and the split are on.

## Not there

Web forms make no deals, and portals offer no field of the feature.

Conditions and actions of workflows on single members, a notice to somebody who joins a team, and
teams of other modules.
