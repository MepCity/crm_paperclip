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
- The API limit governs programs. Every request that the browser does not mark as one of our own
  pages (`Sec-Fetch-Site: same-origin`) counts as a program (`channel.ts`). Browsers leave the mark
  out over plain HTTP, except on the same computer, so there the pages keep to the limit as well:
  use HTTPS. A program that has somebody's session and forges the mark passes; it is no barrier
  against a signed-in person who may read the field anyway.
- A data backup stays complete: it is the copy of all records that the organization keeps.

### Bases, consent and requests

- Consent belongs to the primary e-mail address, kept as a keyed hash, so records that share an
  address share the consent. Asked, given, refused and expired are kept with their history.
- Where the basis is consent and it was not obtained, the policy of the settings decides: go on, go
  on without chosen actions (edit, e-mail, call, API, export), or stop as if locked.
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

The record service and the mail outbox ask `processingRestrictions` (`compliance/standing.ts`) by
themselves, so no screen, import, rule or function can leave the check out. It stands beside general
record locking and is no second kind of it: it holds for everybody and only the compliance
permission lifts it. An erasure takes the general lock of the record and its reason along.

| Action stopped | What is refused |
|---|---|
| Edit | Every change and deletion of the record |
| E-mail | Mail with an address of the person among its recipients, whichever address field holds it |
| Call | Logging, planning or changing a call with the record; its owner, its tags and the link to the person can still change |
| API | Reading and writing by programs, functions, webhooks, connections, queries, widgets and scripts |
| Export | The record is left out of files |

The person's own requests, their answer page, the file handed to them and the erasure go on working.

### Health data

- A main switch and four restrictions, all off at first. Without the main switch nothing is
  withheld; the marks stay. Fields are marked in the layout editor; only some kinds of field can be.
- "API" withholds the marked fields from programs, "export" from files, "third-party applications"
  from webhooks, functions, connections, queries, widgets, client scripts and addresses with field
  values. "Other applications of this product" is stored and has no effect: there is none yet.

### Ways out

Work that leaves the application runs inside `throughChannel` (`access/channel.ts`). Every access
snapshot taken there lacks the withheld fields and records, for administrators too, and formulas
over a withheld field go with it. Not covered, on purpose or because it stays inside:

| Way | Why |
|---|---|
| Data backup and backup of the installation | Complete by design; only administrators reach the first |
| An export file made before the limit was set | It is finished; delete it from the export history |
| Printing or copying a page, the forecast file | It holds what the person sees on the screen |
| Mail merged and sent by a person | A person decides; the address is checked when it is written and again when it leaves |
| Notifications, signals, search and audit log on our pages | Shown inside the application only, with the rights of the viewer; the mail of a reminder leaves such a title out |
| Portals | The visitor sees their own data |
| Requests that a signed-in person makes from our pages | See the API limit above |

Approval requests, notifications, decided form submissions and the list of portal users keep names
beside the records. A program gets none of them for a record whose processing is stopped, and a
request in review shows it no withheld field.

### Erasure

Order: the tables of the database and the receipt, then the record store, then the tables again with
the names in the audit log, then the bytes of files. A stop in between leaves nothing that a repeat
does not finish.

Every stored export file of the organization goes, whatever its module: a file of deals or calls can
name the person too. An export that is running then ends without a file. The history of imports
loses the numbers of the erased records. In both histories, the export history being kept for 180
days, the name of a file or of an exported view that holds the name or the address becomes a dash,
as such a name leaves the audit log. Capitals, accents and what stands between the words do not
count here: `sukru_isik.csv` goes too.

A further address of the person is looked for like the first one, unless it is the first address of
somebody who stays. A chat message with an address is deleted as its author would delete it, and a
repeating activity goes on without the person. `erase-tables.int.test.ts` lists what an erasure does
to every table; a new table fails it until somebody decides.

What stays, and why:

| Stays | Why |
|---|---|
| Deals, activities and other records, without the link to the person | They are records of the business |
| A receipt: counts, who erased, when | Proof that the request was met; no name |
| A keyed hash of the address, only when the person asked to be blocked | Otherwise the block could not work |
| Audit entries without the name | The trail must stay whole |
| The number of the deleted record in a connected workflow | It names nobody and leads nowhere |
| The keyed hash of an address that unsubscribed | It keeps the wish not to be written to; no name |
| Names of documents, comments on commissions and partners | Typed by hand and tied to no person |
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

### TV channels

- A channel shows KPIs, leaderboards, targets and games in turn, each for its own time, and reads
  the numbers again every minute. KPIs and leaderboards carry the change in percent against the
  period before.
- **A screen needs a signed-in user; there is no public address.** Numbers about people do not belong
  behind a link that can be passed on. The policy for idle sign-out counts for screens too, so a
  screen needs a user without it.
- Making and changing a channel needs the Manage Motivator permission. It is shared with chosen people
  or everybody in the organization; others get "not found", other managers included.
- The numbers follow the rights of whoever saved the channel last, at the moment they are read. A
  viewer sees all of the channel, also what they cannot see elsewhere, and nothing beside it. What
  its author may not see is shown as such.
- A deleted KPI, target or game leaves the channel. Without a connection the last numbers stay with
  their time; once the channel is no longer shared the screen shows none.
- Guesses: 20 channels of 20 slides, 5 to 600 seconds per slide, eight rows of a list.
