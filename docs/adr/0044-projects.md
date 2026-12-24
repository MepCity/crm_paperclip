# ADR 0044 — Projects

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md),
  [ADR 0021](0021-reports-over-related-modules.md)

## Context

In the reference the Projects tab connects a separate product. We have none to connect, so the tab
holds a light module of our own. Of the reference only the empty page is known: a headline, three
cards and a start button. Everything below is our own design unless it says otherwise.

Since [ADR 0059](0059-apps-and-menus.md) the module is closed until an administrator starts it from
that page.

## Records, not a second world

- `Projects` is an ordinary module of the record store: list, board, filters, import, export, mass
  actions, automation, layouts and rights are the shared ones. No table was added.
- Milestones, time records and templates are child modules, like the lines of a price book: records
  without a page, whose module rights are those of Projects.
- A task of a project is an ordinary task whose "Related To" is the project, so it is in the
  calendar, the reminders and "My Jobs" like every other. Four fields hold its place in the plan:
  start, milestone, order and what it waits for. They are entered in the plan, shown on the task
  only while it belongs to a project, and cleared when it leaves.

## Dates and dependencies

- One kind of dependency: finish to start. A task may start the day after the last one it waits for
  ends. A dependency that would close a circle is refused.
- A day that is too early is refused when somebody names it. A new dependency moves the task behind
  the other one. What waits for a moved task moves later with it and keeps its length.
- Nothing moves to an earlier day by itself. Completed and locked tasks stay where they are.
- Days are calendar days; weekends and holidays count.
- These moves are part of the same commit, with history and automation as for any other change.

## Totals

Progress is the share of completed tasks in whole percent, rounded down. Logged and billable hours
come from the time records. The project stores all three, so lists, filters and reports have them;
the store writes them whenever a task or time record changes, and nobody can type them.

## Rights

- Members of a project can read it, whatever sharing says. Its tasks are open to whoever the
  project is open to, for editing at most; deleting one needs the right to the task itself.
- Somebody removed from the organization is no member of any project any more, also of those in the
  recycle bin: an invitation gives nothing back. The history of the project shows it.
- Milestones, and time entered for somebody else, need the right to edit the project. Everybody
  else records their own time.
- An existing organization gets the module by migration 0265. Every profile starts with the rights
  it has on Deals, so nobody gains access that was not given.

## Templates

- A template keeps milestones and tasks with their distance from the first day, their order and
  dependencies, and the budgeted hours. People, states and time records are left out.
- A project is made from it in one commit. Every row passes the rules of its module; one refusal
  leaves nothing behind. It needs the right to create projects and tasks.
- A template holds at most 200 tasks and 50 milestones. Whoever may create projects may save one.

## Consequences

- A won deal offers "Create Project" in its header; deals and accounts have a Projects list.
- An organization that already uses several currencies gets the currency of the budget with the next
  change in its currency settings. Until then a budget is in the home currency.
- Left out: working calendars, other kinds of dependencies, a baseline, and renaming a template.
