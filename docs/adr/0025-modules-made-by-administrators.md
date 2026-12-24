# ADR 0025 — Modules made by administrators

- Status: Accepted for the experiment
- Depends on: ADR 0011 (customization), 0017 (access), 0020 (record store), 0021 (reports)
- Supersedes: the sentence of ADR 0011 §1 that puts custom modules outside its scope

## Context

Every module is defined in code: a bundle in `records/fixture/registry.ts`, a screen in
`apps/web/src/modules/registry.ts`, and its name in about twenty lists (reports, workflow, import,
print, notes, ...). An administrator now has to be able to make one at run time, for one
organization, without another organization noticing.

## Decision

1. **A made module is called `CustomModule<number>`.** The number is counted per organization and
   is never used twice, also after a deletion. The name stands in addresses, in the API and in every
   stored reference. The two names people see are labels and can change at any time without touching
   a record, a rule or a link.
2. **What the name means is code, that it exists is data.**
   - `records/made-modules.ts` answers "is this the name of a made module" from the name alone. The
     standard fields, the views, the hooks, the screen and the abilities of every made module are
     the same, so they come from one template (`fixture/made/template.ts`, `modules/made/definition.ts`)
     and are shared by all organizations. Nothing in them comes from an organization, so a process
     that serves several cannot mix them up.
   - Whether an organization *has* the module is one entry of kind `made_module` in its own record
     state (ADR 0020), behind the tenant key and row-level security of that table. Every read and
     write goes through `moduleBundle` and `CustomizationStorage.exists`, which answer "not found"
     for a module that the organization does not have, whatever another one has.
3. **Labels, fields, layout and rules are the customization of the module** (ADR 0011). A new
   module starts with a stored snapshot that names it; there is no second place for a name.
4. **Asking and listing are two questions.**
   - *May this module do X?* is a pure function (`isReportModule`, `isAutomationModule`,
     `hasNotes`, ...). It knows a list of built-in modules and says yes to every made one.
   - *Which modules are there?* needs the organization. The server asks `madeModules(orgId)`; the
     browser gets the list once with the organization layout and reads it through
     `useMadeModules` and `useModuleScreens`. A picker shows `[...BUILT_IN, ...made]`.
   A new feature that writes its own list of modules without these two is a mistake.
5. **Creation** is one commit of the organization's write queue: the check of the names, the number,
   the entry and the snapshot. Two administrators who send one name at the same time get one module
   and one refusal, also from two processes (the revision fence runs the check again).
6. **Access lives in another connection**, so it cannot be part of that commit. The entry says
   `pending: "access"` with the chosen profiles until the profile rights are written. Nobody but an
   administrator can see the module in between: a right that is not stored is a refusal. The step
   first removes whatever is stored for the name, can be repeated, and is finished after a crash
   whenever the module list is read. Deleting for good works the same way:
   the commit removes records, definition and links and says `pending: "cleanup"`; what other tables
   hold (reports, dashboard components, work queues, rules, rights) goes in a step that can be repeated.
7. **Rights.** A chosen profile gets view, create, edit and delete, and those tools (import, export,
   mass update, ...) that it already has for some other module. A profile that was not chosen gets
   nothing. The organization default is private, as for every other module.
8. **Names** are 1 to 50 characters, begin with a letter or a digit and hold letters, digits, spaces
   and `_ - & ' ( ) . , /`. Neither name may equal one of the names, singular or plural, that
   another module is shown with, in either language and in any case.

## Deletion

Only a made module can be deleted for good. The dialog lists what goes with it, with counts. It is
refused while a lookup field of another module points to it or a rollup of another module reads it.
The entry stays as a tombstone, so the number is not given out again and the audit log still knows
the name. A lookup field that was deleted before cannot be restored once its module is gone.

A hidden module keeps its records, rules and addresses; it only leaves the menu, the create menu,
the search and the pickers. Status and order are changed on the module list.

## Not decided here

- Team modules need users grouped in teamspaces, which this CRM does not have. The choice is shown
  and disabled.
- Web forms, portals, cadences, journeys, ads and e-mail lists know a fixed set of modules in their
  database constraints. Made modules are absent there, and in scoring rules and assignment
  thresholds, which name their modules in code.

> Note, 2026-12-23: teamspaces exist now (ADR 0036).
>
> Note, 2026-12-24: team modules are made and used as [ADR 0046](0046-team-modules.md) says.

## Rejected

- *A name taken from the label* (`Projects`): readable addresses, but whether `Projects` is a module
  would depend on the organization in several hundred synchronous places, in a process that serves
  many organizations.
- *A table of its own for definitions*: the definition and the records could then not be committed
  together (ADR 0020 §9), and a crash could leave one without the other.
- *Generated code or tables per module*: rejected in ADR 0011, option D.
