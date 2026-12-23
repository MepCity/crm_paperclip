# ADR 0043 — Sandbox and Copy Customization

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md),
  [ADR 0033](0033-data-administration.md), [ADR 0037](0037-security-policies.md)

## Context

Administrators want to try a change of the configuration before their colleagues see it, and to
carry a configuration to another organization of the same installation. The reference CRM offers
both under Settings > Data Administration. What our notes and the public help do not say is marked
"guess".

## A sandbox is an organization of its own

`organizations.sandbox_of` names the production organization. Row level security, the record store
and every service already keep organizations apart, so nothing that runs inside a sandbox can read
or change production. A second "environment" column in 180 tables would have to be right in every
query instead.

- Ids are kept in the copy, so an item of the sandbox and its original have the same key.
- Members and their rights are copied, because rules, owners and shares name people. Only the people
  on the sandbox's access list may enter, and only while they are still members of production, the
  sandbox is active and production's own security policies let them in. `findContext` in the tenancy
  package is the one place that decides it.
- Everything that looks at "all organizations of a person" (sign-in, password rules, reset links,
  the switcher) leaves sandboxes out.
- Members, invitations, security policies, trusted domains, data backups and further sandboxes cannot be
  managed inside a sandbox.
- A rebuild makes a new organization and drops the old one. Nothing that still holds the old id can
  write into the new copy.
- At most two sandboxes exist at a time.

### Nothing leaves it

- Webhooks and connections refuse for a sandbox in front of the network and the run says so.
- The worker runs only what a change of a record in the sandbox started. Everything driven by the
  clock (schedules, reports, reminders, cadences, journeys, backups) is dropped for a sandbox.
- No mail provider exists yet. A future one has to ask `isSandbox` as well.

### Data

Configuration only; sample data (10 records per module, never production's); or partial data: the
newest N records of the chosen modules, with the records they cannot exist without. Notes, files,
history and activities of the timeline stay behind. A lookup to a record that was not copied is empty.

## One core for both features: `packages/core/src/configuration`

- `kinds.ts` lists every kind of item: its table and child tables, or its place in the record store,
  the columns that only describe its use, and the settings page it belongs to.
- `read.ts` reads all items of an organization in one statement.
- `diff.ts` compares three states: the copy as it was made (hashes only), the sandbox and production.
  An item is a change when the sandbox differs from the copy and from production. It is a conflict when
  production differs from the copy too.
- `apply.ts` writes chosen items into an organization: tables and record store in one transaction. The
  record store takes the table writes along in its own commit (`FixtureStore.alsoInCommit`).

A deployment therefore happens as a whole or not at all. The comparison is repeated inside that
transaction. Afterwards the history of deployments and the audit log name the items, never their
values.

Dependencies come from the content: a chosen item that names another changed item needs it. A deletion
is refused while something in production still names the item. Records of a sandbox get ids from a
range of their own, and an item that names one is refused: that record does not exist in production.

### Secrets

Reading replaces every secret by a random-looking mark: addresses and parameters of webhooks, address parameters with
the name of a secret, and variables that are not meant for templates. Only the marked form is copied,
hashed or packed for another organization. A deployment puts production's own value back where a
mark is met; a mark without a known value leaves the item switched off. Connections are never copied.
Literal secrets that somebody wrote into the code of a function cannot be recognised.

### What travels

| | |
| --- | --- |
| Deployed | modules, fields, layouts, rules of fields, pipelines, list views, profiles, roles, groups, sharing, approval and review processes, workflow and assignment rules, actions, connected workflows, circuits, blueprints, functions, client scripts, static resources, widgets, buttons, links, web tabs, templates without files, reports, dashboards, home pages, teamspaces, kiosks, wizards, canvas, components, queries, variables, locking, thresholds, taxes, booking, price and product rules |
| Copied, not deployed | currencies, time zone, fiscal year, hours, company details, scoring rules, segmentations, territories, board settings, translations |
| Not copied | connections, schedules of functions and reports, web forms, portals, cadences, journeys, signals, forecasts, motivator, compliance, security policies, trusted domains, sender addresses, personal settings, documents and files |

Scoring rules, segmentations and territories start long runs over all records, and schedules would
start by themselves: carrying them half would be worse than leaving them. The screens say so.

## Rights

`admin.manageSandbox` (administrators; can be given to a profile) makes, rebuilds, deactivates, deletes
and deploys. A deployment also asks for the right of each item's own settings page, and items of access
and code need the administrator profile, so nobody gains rights through a sandbox.

## Copy customization

- The receiving organization makes a key: valid 24 hours, shown once, stored as a hash.
- An administrator of the sending organization enters it and confirms. The configuration is packed
  at that moment, with marks in place of secrets, and kept until the receiver has finished or the key ends.
- The receiver sees the source, and starts and confirms. A receiving organization with a
  configuration of its own has to delete it first (own step, same transaction).
- People named in rules become the owner of the receiving organization. System profiles and the top role
  are matched to those of the receiver.
- At most three receipts per organization, and fewer than 100,000 records. A history tab lists them.
- Left out as in the reference: web forms, report schedules, regional settings, connections,
  logo, price and product rules, currencies.

## Consequences

A new configuration table has to be entered in `kinds.ts` or in its list of things left out; a test
compares both with the database. A new way out of the application has to ask `isSandbox`.
