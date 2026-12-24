# ADR 0059 — Apps beside the CRM, and the menus of the reference

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0044](0044-projects.md), [ADR 0045](0045-incentives.md), [ADR 0047](0047-partners.md),
  [ADR 0050](0050-account-based-marketing.md), [ADR 0057](0057-partner-commissions.md)

The menus have the names, the order and the places of the reference, as seen in its Turkish
interface. Account-based marketing, incentives and partner management are not part of its CRM: they
are apps an administrator installs from the app menu at the top left. "Guess" marks what was not
seen, because no app is installed in the reference we can read and nothing was installed there.

## Apps

- `installed_apps` (migration 0336) holds who installed which app and when. No row means closed. No
  organization has one at first, also those that used the areas before.
- `apps/model.ts` in `packages/core` names what each app brings: modules, rights and features. Access
  snapshots carry the closed apps, so one place decides for administrators too.
- While an app is closed, its pages answer "not found" and its modules, fields, settings, "+" entries
  and choices in reports, automation, search and portals are hidden. A saved rule or layout keeps
  what it says about them, and has no row in Settings meanwhile.
- Removing an app closes it and deletes nothing; installing it again shows everything as it was
  (guess). Installing and removing are in the audit log.
- Only administrators see "Ready to install" and "Manage Apps" (guess). A question comes before both
  steps (its text is a guess).
- VoC needs analysis by artificial intelligence and is shown as not available.

## Projects

- In the reference, Projects is no module but an entry that introduces a separate product. Our
  module is therefore an app too, closed at first: its records, reports, related lists, the "create
  project" command and the plan fields of tasks show once it is installed.
- It is not in the app menu, because the reference does not have it there. The entry opens the
  introduction, where an administrator starts it ("Get Started"). It then stays in the menu of the
  CRM, and "Manage Apps" removes it (guess).
- "Don't show this tab again" takes the entry out of the person's own menu. Installing brings it
  back (guess).

## Workspaces

- An installed app has a side menu of its own. The app menu switches between it and the CRM, whose
  menu names nothing of it.
- PRM: partner companies, partner contacts, deal registrations and partner commissions, with its
  settings under Settings > PRM. ABM and Incentives have one row each (rows and their order: guess).
- The "+" menu offers partner records only inside PRM (guess).

## Menus

- Side menu: fixed rows, the teamspace with its "..." menu, a search in the rows, then the folders
  and rows of the teamspace. Another organization is chosen in the user menu, as in the reference.
- Hidden, the side menu leaves a column of icons with their names on a wide page; the teamspace
  opens beside it, with its search. On a narrow page nothing of it stays.
- A search that fits the name of a folder shows the whole folder.
- "My Requests" is the page of the reference for people who only send requests to a team module; it
  stands with the fixed rows and nobody else has it.
- Bottom bar: pins, chats and contacts at the left. Channels stand among the chats, and a search
  there also finds public ones to join.
- Motivator belongs to the bottom bar. While it is off, the icon opens its settings for those who may
  switch it on, and is hidden for others (guess).
- Feeds, the list of threads and "new organization" have no place in the menus of the reference. They
  are out of ours, their code and addresses stay.
- Agents, Vibe, MCP and SalesInbox are not built and have no row.

## Limits

- The entries of the audit log and the API usage of past days still name the areas of closed apps,
  since their history stays. The filters offer them only while the app is installed.
- What a workflow rule had planned for a module of an app is noted as skipped once the app is
  removed; it is not caught up on when the app comes back.
- Where a rule made before names a field of a removed app, the page of that rule still shows it.
