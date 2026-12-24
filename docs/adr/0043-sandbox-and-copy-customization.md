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
- The list keeps the role, profile and place in the role tree production gave each person then. When
  production changes any of them, or their profile loses Manage Sandbox, the sandbox is closed to
  them at once. The list says so; saving it or a rebuild lets them in with their rights of today.
  Leaving production, or the list, ends the access at once too. Other changes inside a profile
  reach a copy with its next rebuild: a sandbox is where such changes are tried.
- Erasing a person in production (ADR 0042) erases the copies in every sandbox too.
- A rebuild makes a new organization and drops the old one. Nothing that still holds the old id can
  write into the new copy.
- At most two sandboxes exist at a time.

### Nothing leaves it

- Webhooks and connections refuse for a sandbox in front of the network and the run says so.
- The worker runs only what a change of a record in the sandbox started. Everything driven by the
  clock (schedules, reports, reminders, cadences, journeys, backups) is dropped for a sandbox.
- What still runs inside: rules, connected workflows, circuits and functions after a change of a record,
  the next activity of a series, and a mail merge somebody asked for. A test keeps that list.
- Writing a message is refused, and the job that sends one never runs. Mailboxes, their messages and
  credentials are never copied.
- Nobody comes in from outside: a portal cannot be made and a web form cannot be published in a
  sandbox, and an address of one that exists all the same leads nowhere.
- A mass e-mail can be neither sent nor planned in a sandbox. Its unsubscribe links open nothing and
  take nobody out of the mailings, here or in production. Who asked production for no more mail is
  asked there, not copied (ADR 0051).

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
So is an item that names something production has deleted since the copy was made.

Web forms, portals, cadences, forecasts and the other definitions that are not carried can use a field
or an option too. `outside-uses.ts` refuses to take one away while they do, as deleting it by hand does.

A sandbox numbers its made modules behind a gap. Production gives out the lowest number never used, so
the two do not meet after a module was deployed.

### Restrictions on data

A sandbox with production's records must be no way around the compliance settings (ADR 0042). It has
none of its own: limits on personal fields, health data, stopped processing, consent and the list
of erased addresses are read from production whenever they are asked (`governing`), so a restriction
made later holds too. The mark of a health field is part of the field and travels with it, into a
sandbox, a deployment and a copy for another organization. In a sandbox production's marks count
beside its own, so removing one there opens nothing. The settings cannot be opened or changed inside.
Field masks (ADR 0053) are read from production in the same way.
A copy for another organization brings the marks, never the settings.

### Secrets

Reading replaces every secret by a random-looking mark: addresses and parameters of webhooks, address parameters with
the name of a secret or named `code`, also in the links of an e-mail template, and variables that are not meant for templates. Only the marked form is copied,
hashed or packed for another organization. A deployment puts production's own value back where a
mark is met; a mark without a known value leaves the item switched off. Connections are never copied.
The value comes only from the same item in production: a mark that was moved into another item reveals
nothing. An address typed in the sandbox itself is deployed as it is.
Literal secrets that somebody wrote into the code of a function cannot be recognised.

### What travels

| | |
| --- | --- |
| Deployed | modules, fields, global sets, layouts, business cards, rules of fields, pipelines, list views, profiles, roles, groups, sharing, approval and review processes, workflow and assignment rules, actions, connected workflows, circuits, blueprints, functions, client scripts, static resources, widgets, buttons, links, web tabs, unsubscribe links, templates of e-mails, documents and letters without files, reports, dashboards, home pages, teamspaces, kiosks, wizards, canvas, components, queries, variables, locking, thresholds, taxes, booking, price and product rules |
| Copied, not deployed | currencies, time zone, fiscal year, hours, company details, scoring rules, segmentations, account-based marketing, team selling, territories, board settings, translations |
| Not copied | connections, schedules of functions and reports, web forms, portals, partner programs with their settings, cadences, journeys, signals, forecasts, motivator with its channels, incentives, mailboxes, compliance, security policies, trusted domains, sender addresses, mass e-mails and opt-outs, files of mail merges, personal settings, documents and files |

Scoring rules, segmentations, account-based marketing and territories start long runs over all records, and schedules would
start by themselves: carrying them half would be worse than leaving them. The screens say so.

Global sets (values shared by the pick lists of several modules) are items too. A set is written
before the fields that name it and deleted after them. Every module with a field on a changed set is
checked against its records again, so a value that records still hold keeps a deployment from
starting. A sandbox always gets the sets, whichever pages it was made with.

The ready document templates are made in production before the first copy, so that both sides know them
by the same id. Images and the logo of documents are files and are not copied. A template that has
images in production cannot be deployed: a save in the sandbox has already taken them out.

Team modules (ADR 0046) stay in production, and so do their records and all that names them: a copy
would open them to the administrators of the copy. The ready-made teamspace is copied without their
entries; once it is deployed, they stand at the end of the menu. Copying a setup leaves them out too.

## Rights

`admin.manageSandbox` (administrators; can be given to a profile) makes, rebuilds, deactivates, deletes
and deploys. A deployment also asks for the right of each item's own settings page, and items of access
and code need the administrator profile, so nobody gains rights through a sandbox.

## Copy customization

- The receiving organization makes a key: valid 24 hours, shown once, stored as a hash.
- An administrator of the sending organization enters it and confirms. The configuration is packed
  at that moment, with marks in place of secrets, and kept until the receiver has finished or the key ends.
- The receiver sees the source, how many items arrive and are deleted and what was left behind, then
  starts and confirms. Its own configuration goes in the same transaction, together with what records
  held in deleted fields. The reference locks the screen meanwhile and has a separate step for the
  deletion; one transaction needs neither.
- Modules the receiver made hold records, so it has to delete them itself first. Until then the copy
  refuses to start.
- Made modules get numbers the receiver never used, because deleted ones are not given out again.
- People named in rules become the owner of the receiving organization. System profiles, the top role
  and default groups are matched to those of the receiver. Its profiles and roles that a member has stay.
- Private lists and reports of the receiver's members stay unless they need something that is deleted;
  those of the source are never sent.
- An item that names a record of the source, or has files, stays behind with everything that needs it.
  The receiver sees the list before it starts.
- At most three receipts per organization, and fewer than 100,000 records. A history tab on both
  sides lists them. A package has to be started within the 24 hours of its key and is then dropped.
- Neither side may be a sandbox.
- Left out: everything a deployment leaves out (table above), and price and product rules.

## Consequences

A new configuration table has to be entered in `kinds.ts` or in its list of things left out; a test
compares both with the database. A new way out of the application has to ask `isSandbox`.
