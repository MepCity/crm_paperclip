# ADR 0040 — Territories

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md),
  [ADR 0036](0036-home-pages-teamspaces-segmentation.md)

A second way to share records: by what the customer is, not by who owns the record. Off until
somebody with `admin.userManagement` starts it; while it is off, nothing is different for anybody.
What the reference neither showed nor documents is marked "guess".

## Territories and records

- A territory has a name, a parent, a manager, members, one permission for its people (read, or
  read, write and delete) and a rule for accounts, leads and deals each. At most 500 of them.
- Somebody removed from the organization leaves every territory, as its manager too; the rules and
  the records in it stay. An invitation gives nothing back.
- They are entries of kind `territory`, `territory_settings` and `territory_run` in the record store,
  so that a rule, the records it assigns and the rights that follow change in one commit. Migration
  0218 raises the access version of the organization with every such change.
- A record keeps its territories in the hidden value `$territories`: those given by hand, with who
  and when, and the state of the rules that its automatic ones were worked out with. It is read as
  the read-only field `Territories` of accounts, leads, contacts and deals, which exists only while
  the feature is on. Lists, filters, views, reports, exports and field permissions treat it like any
  field with several values. In a module where the organization made a field `Territories` before that
  name was reserved, its field stays and this one is called `Territories__s`.

## Which territory

- The rules are worked out in the write that creates or changes a record, never afterwards. The
  record goes to the deepest territory whose rule and all rules above it fit; a level without a rule
  lets everything through (guess), but a branch without any rule takes nothing.
- A rule reads days in the zone of the organization, which is kept with the settings. After a change of
  the zone the rules run again.
- Contacts have no rule and follow their account. Deals follow their rule, else their contact, else
  their account. With several territories to choose from, the one the owner is in wins (guess).
- Rules of leads and deals are switched on separately. Without them leads are assigned by hand only.
- An account, lead or contact is in at most 10 territories (guess: the first in the order of the
  tree), a deal in one. A territory given by hand stays until it is taken out by hand; an automatic
  one cannot be taken out. A deal with one given by hand gets no automatic one.
- Administrators assign everywhere, managers in their own territories and those below, and only
  records they may change. In bulk all records change or none.
- A changed rule is followed by a run over the stored records, 500 in one commit with pauses, which
  goes on after a restart. Rights do not wait for it: until a record was visited, its territories are
  worked out while it is read.

## Who sees what

One place decides, as before: `recordLevel` in `packages/core/src/access/evaluate.ts`, asked through
the checker of the record service. The snapshot of a person holds a level per territory; a record
gets the highest of owner, role, sharing and its territories. The profile still limits all of it.

| Person | Gets |
|---|---|
| Member | the permission of the territory |
| Manager | at least read and write; the territories below as well, where these have no manager |
| People of a territory above | read (guess for members; the reference says "users in superior territories") |

- Records below another one (notes, attachments) follow it. Activities do not (guess).
- Somebody who manages users without being an administrator gives nobody more than they reach
  themselves (`docs/security/delegated-administration.md`), also by a rule that finds more records.
- Territories only add rights. Leaving one, changing a rule, deleting one or switching the feature
  off takes effect with that commit: the version rises and no older snapshot is used again.
- Groups can hold the people of a territory, or of it and those below; sharing rules name groups, as
  in the reference. A territory that a group names cannot be deleted (guess).

## Forecasts

Forecasts can be made by territory. The rows are the territories with their people, one row per
territory for somebody in several, a row for owners outside the territory and one for deals without
one. The calculation is the one of forecasts by role with other rows. Administrators see everything,
managers their branch, members their own rows. Whoever may not see the
field Territories of deals sees none of these forecasts. Changing the basis deletes or archives forecasts like
a change of the model; switching territories off deletes those made by territory.

## Speed

Processor time for one request, 50,000 leads, median of 20, before and after (200 territories, about
49,000 leads assigned, a member who reads 9,600 of them through territories):

| | Before | Feature off | Feature on |
|---|---|---|---|
| List, administrator | 115 ms | 120 ms | 197 ms |
| List, member | 28 ms | 29 ms | 89 ms |
| Create, edit | 107–120 ms | 105–115 ms | 102–120 ms |
| Rights of a person after a change | 1 ms | 1 ms | 1.5 ms |

A run over all 51,000 records takes 36 seconds in the background. The names of all territories are in
the field's definition, so everybody who may see the field can read them.

## Left out

Territory managers cannot add territories or people. Home pages, teamspaces and views are not shared
with territories directly (through a group they are). Territories made from roles start with "read";
the only holder of a role that has roles below becomes the manager (guess).
