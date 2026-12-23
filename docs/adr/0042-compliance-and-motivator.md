# ADR 0042 — Compliance settings and Motivator

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md),
  [ADR 0033](0033-data-administration.md)

## Context

Two areas of Settings were switched off. The notes on the reference and the vendor's public help
describe both; what neither says is marked "guess" or "own addition".

## Compliance

### Limits for personal and sensitive fields

- Fields are marked per module as personal or sensitive. Three limits of the organization (exports,
  API, functions) withhold no marked fields, the sensitive ones or all. The server applies them, for
  administrators too.
- The API limit governs programs. A request that does not come from our own pages counts as a
  program (`channel.ts`). It is no barrier against a signed-in person who may read the field anyway.
- A data backup stays complete: it is the copy of all records that the organization keeps.

### Bases, consent and requests

- Consent belongs to the primary e-mail address, kept as a keyed hash, so records that share an
  address share the consent. Asked, given, refused and expired are kept with their history.
- Where the basis is consent and it was not obtained, the policy of the settings decides whether
  editing and e-mail stay possible.
  The reference also restricts calls and the API there; both are not offered.
- Changing the settings, stopping, erasing and closing a request need the compliance permission.
  Setting a basis, making a link and adding a request need the right to edit the record (deviation).
- Guesses: months a consent is valid, "refused" as a state, days a link is valid. The file handed to
  the person holds the fields of the record only.
- No mail provider exists yet. The page says so and gives the link to copy; nothing claims "sent".

### Public page

- The token is long, expires, works once and is stored as a hash. A new link replaces the older one.
- Unknown, expired, used and erased links get the same answer. The page names the organization and
  never the person.

### Locking

Stopped processing refuses changes through one observer of the record store (`processingGuard`).
It stands beside general record locking and is no second kind of it: it holds for everybody, rules
and functions included, stops mail to the person, and only the compliance permission lifts it.
An erasure takes the general lock of the record and its reason along.

### Erasure

Order: the tables of the database and the receipt, then the record store, then the tables again with
the names in the audit log, then the bytes of files. A stop in between leaves nothing that a repeat
does not finish.

Every stored export file of the organization goes, whatever its module: a file of deals or calls can
name the person too. An export that is running then ends without a file. The history of imports
loses the numbers of the erased records, and the name of a file that holds the name or the address.

What stays, and why:

| Stays | Why |
|---|---|
| Deals, activities and other records, without the link to the person | They are records of the business |
| A receipt: counts, who erased, when | Proof that the request was met; no name |
| A keyed hash of the address, only when the person asked to be blocked | Otherwise the block could not work |
| Audit entries without the name | The trail must stay whole |
| The number of the deleted record in a connected workflow | It names nobody and leads nowhere |
| Data backups, up to 7 days | They expire by themselves |
| Backups of the whole installation | The operator deletes them by age, and repeats erasures after a restore ([guide](../ops/backup-and-restore.md)) |
| Snapshots of forecasts with names of deals | A past forecast cannot be changed |
| Names typed by hand into other records and their timelines | Shown as a list once, to be cleared by hand |
| A file uploaded for an import that was not started, up to 30 minutes | It is in the memory of one process |
| Downloaded files, mail already sent | Out of reach |

## Motivator

- A KPI is a module, a date, a person who gets the points, conditions, and points per record or the
  value of a field. It reads through the same engine as reports, in the home currency and with the
  same rounding, so its sums equal those of a report with the same conditions.
- Sums per person and day are kept as long as the records of the module did not change. A test
  builds 50,000 deals and prints both times.
- A target belongs to the company, a role, a team or a person. A role counts the roles below it
  (own addition). Weeks start on Monday, years follow the fiscal year.
- A game has players or teams, one or more KPIs, rounds by day, week or month, and spectators.
  The leader of a finished round gets a trophy; a target reached gives its badge.
- Results of finished rounds and periods are written down by the worker each minute and never change
  afterwards. The rules of a KPI cannot change while a game with it runs. A game ended early has
  today as its last day.
- **What a viewer sees**: players and spectators see the points of their game. Amounts per KPI, other
  people's targets and totals show only when the viewer may read the fields and all the records behind
  them; otherwise "Hidden". Members and the lead of a team see its total.
- Limits (guess): 30 KPIs, 50 targets with 10 holders, 50 teams of 100, 10 unfinished games with 100
  players or 15 teams, 5 KPIs and 60 rounds.
- Not built: the view for a television screen.
