# Organization customization

Fields, layouts, module labels and the lead conversion mapping an organization changed, resolved
over the built-in definitions. ADR 0011 describes the model, ADR 0020 how it is stored.

## One definition

- `resolveEffectiveModule(baseline, snapshot)` is the only place that combines the built-in module
  (`baseline`) with what the organization changed (`snapshot`). The record service, the wire
  routes, forms, lists, imports, reports, rules and every other surface read its result through
  `getModule` / `getModuleProjection`. A list of field names in a screen is a mistake:
  `apps/web/src/modules/added-fields.test.tsx` fails when a surface ignores an added field.
- A snapshot holds only changes. Field patches merge by stable field ID; `views`, `picklist`,
  layouts and saved views replace their complete value. Unknown keys are refused.
- API names are fixed once given, unique in the module and never reused, also after a deletion.
  `custom: true` on a field means the organization named it, so its label is shown as typed.
- `field-types.ts` lists the types an organization can add. A percent is a `double` with
  `percent`, a user field an `ownerlookup`, a multi-select pick list holds a list of stored
  values and a radio field is a pick list with `radio`.
- A formula and a rollup summary have the data type of their result plus `formula` or `rollup`.
  They are worked out from what the reader may see at every read and never stored, so they are
  right after any write, restore or restart, and a changed formula holds for old records at once.
  A calculated field is hidden from everyone who cannot see all of what it uses. It takes no part
  in searches, timelines, conversions, layout rules and portals. `records/formula` parses and
  bounds formulas; `records/rollup.ts` says what a rollup can add up. A rollup never builds on
  another one, so modules cannot wait for each other's results. The coordinator refuses to delete
  or change a field of another module that a rollup uses.
- A multi-select lookup (`records/multi-lookup.ts`) keeps a list of references in the record that has
  the field. The other module needs no field: `relatedLabel` titles the related list that its
  record pages get, and a change made there edits the record that keeps the list. A link to a
  record in the recycle bin is not shown and comes back with it.
- A subform (`records/subform.ts`) keeps a list of rows in the record that has it, so they are saved
  and undone with the record. `subform.columns` are checked and shown like fields. Rows nobody
  filled in are dropped; a fixed subform has the same rows in every record. What adds rows up is a
  rollup summary with `subform: true`, and only that can be filtered, listed and used in rules. A
  column that is taken out stays in the rows unseen, and its name is not given out again. Product
  lines of documents are of the same data type but have no `subform`.
- An image or file field (`records/files.ts`) keeps the id, name, size and type of each file in the
  record; the bytes are a content blob behind a `record_files` row. A write only names ids:
  `records/fixture/files.ts` accepts one that the record holds, that its writer uploaded, or that the
  record it is cloned, merged or converted from holds, and fills in the rest itself. Records share a
  file, so none is deleted on a write: `attachments/record-files.ts` looks now and then for files that
  no record, also in the recycle bin, has held for a day.
- A system-required field stays required, a system-owned field stays read-only and a built-in
  length can only be made shorter. A required field has to be placed in the layout.
- One default layout per module. Array positions are the order of sections, columns and fields. A
  field outside every section is an unused field: it keeps its values and is still available to
  views, filters and imports.
- The business card of the record page belongs to the layout: at most five fields, or no card at all.
  Until somebody customizes it, each module shows its built-in card. A deleted field leaves the card.
- `externalCriteriaFields` are names accepted only in view criteria (for example
  `Common_Status`), outside the field list.

## Commands

`CustomizationService` takes a freshly resolved `OrgContext`, checks
`admin.moduleCustomization` (ADR 0017) before reading the payload and publishes one command at a
time: `field.create`, `field.patch`, `field.retire`, `field.restore`, `layout.patch`, `businessCard.save`,
`module.patch`, `conversion.patch`, and `validationRule` and `layoutRule`
with `.save`, `.activate` and `.delete`. A field command can carry the layout that places the field.
Every command states the revision it was made for (`schemaRevision`); a stale one is refused with
`SCHEMA_REVISION_MISMATCH` (409) and changes nothing.

Before a publication is accepted, `InMemorySchemaCoordinator` checks the stored records, the
recycle bin included: values must fit a new length, unique fields must not repeat and an option in
use cannot be removed. Making a field required does not touch existing records; the next save of a
record asks for the value.

A field that something uses cannot be deleted, as in the reference CRM; the refusal names every use,
and the settings show them before they ask. `fieldUses` (`@crm/core/records/field-uses`) reads all
definitions through one walker, `namedFields`: formulas, rollups, dependencies, rules, views,
boards, reports, dashboards, forecasts, processes, scoring, assignment, web forms, portals, kiosks,
wizards, Canvas designs and e-mail templates. A new kind of definition is one more line there, as
long as it keeps field names under the keys that `named-fields.ts` lists. Columns of views and places
on layouts do without the field and do not hold it back. The code of functions is not searched. The
reference documents the refusal and some of the places; the complete list is our reading of it.

Deleting a field retires it. No surface shows it, its values stay in the records, and restoring it
brings both back. Values are never purged.

## Validation rules

A rule names a field, the conditions a record must not meet, a message and when it runs (create,
edit or both). `records/validation-rules.ts` evaluates it, in the browser for a form and again on
the server for every write.

- On an edit a rule runs only when the write changes one of its fields, so a stored record that
  already breaks a rule stays readable and its other fields can be edited.
- Enforced: create, edit, inline edit, boards, the API, import (the row is refused with the
  message), conversion, web forms, the portal and merging. A field of an active rule cannot be mass
  updated and is not offered there.
- Not enforced: updates made by workflows, approvals, cadences and journeys, restoring from the
  recycle bin and undoing an import.
- A field that a rule uses cannot be deleted. A rule that names a field hidden from the reader is
  left out of the metadata that reader gets; the server still applies it.

## Dependent fields

A snapshot can say which options of a pick list follow the value of another one
(`fieldDependencies`; commands `fieldDependency.save` and `fieldDependency.delete`).
`records/field-dependencies.ts` is the only reader: forms ask it which options to offer and which
values to empty, and `settleChoices` of the record service asks it on every write. A person's own
choice that does not fit is refused; a value left behind by a change of its parent is emptied, down
the whole chain. Automation and web forms are never refused: the value that does not fit is left
out. An unmapped parent value offers everything, and a stored pair from before a mapping stays
until one of the two fields changes. A child has one parent, and circles are refused.

## Global sets

A global set (`global-sets.ts`) is a list of values that pick lists of several modules share. A field
on one keeps its id in `globalSet` and no copy of the values: `resolveEffectiveModule` puts the
options of the set into `picklist`, so everything that reads a field sees an ordinary pick list. Of
its own the field keeps only "no value". A list in alphabetical order also carries `alphabetical`,
because the order depends on the language the names are read in; the web app sorts again there.

- Every organization starts with the sources, the industries, the countries and the states. The
  built-in address fields use the last two; one that was given values of its own before keeps them.
- `GlobalSetService` changes a set. `publishSet` checks every module with a field on it and then
  stores the set, the modules and the changed records in one commit, with a line in the audit of each
  module. The revisions of the modules move along, so an open form notices.
- An option keeps its stored value when it is renamed. One that is taken away needs another one in
  its place while records hold it (`replaceValues`): the records, those of the recycle bin included,
  default values and mappings of dependent fields follow. It is no edit of the records. What else
  names the value, such as a rule or a process, has to be changed first (`fieldUses` with `values`).
- A field that joins a set takes the option of the same name for each of its own; for others that
  records hold somebody chooses one. Off the set it keeps the values it had, and so does a deleted
  field.
- Stages, lead statuses, currencies and taxes have lists of their own; columns of subforms too.

## Stages and pipelines

The options of the Stage field of deals hold the probability, the record category and the forecast
category of every stage, and are the only place that does: deals, forecasts, reports, dashboards,
blueprints and conversion read them there. `records/fixture/pipeline-service.ts` writes them
(`/settings/pipelines`); `field.patch` refuses them. Every change is one commit with the deals it
touches, those in the recycle bin included:

- A new probability goes to every deal that still has the probability its stage had, with its
  expected revenue. A deal with a probability of its own keeps it. Modified time and timeline stay
  as they are, and so do the kept numbers of forecasts whose period is over.
- A stage that a deal, a pipeline or a blueprint uses cannot be removed. Renaming one keeps its
  stored value.

`pipelines` in the snapshot are lists of stages. The first one adds the field `system:Pipeline` and
the Standard pipeline, which takes in every deal and every blueprint of the Stage field. Readers get
the lists as an ordered dependency of Stage on Pipeline, so forms offer the right stages;
`settlePipeline` (`records/pipelines.ts`) checks every write. A deal without a pipeline gets the
default one, or else the first that has its stage. A person's stage from outside the pipeline is
refused; automated work stays on the stage it had, or starts at the first stage of a new pipeline.
Deleting a pipeline moves its open deals to the stages the administrator chose. Closed deals and
those that wait for an approval or a review keep its name until their stage changes. These moves
start no automation.

## Layout rules

A rule depends on one primary field. Each of its conditions shows fields, shows sections or makes
fields mandatory. `records/layout-rules.ts` turns the active rules and a record into the hidden and
the required fields; forms, quick create and the record page use that result.

- A field or section that a rule can show is hidden until one of its conditions is met. Its stored
  value stays, and the API still reads and writes it. A required field cannot be hidden.
- Mandatory fields are checked on the server for create, edit, inline edit, boards and the API. On
  an edit they are asked for when the write changes a field of the condition or empties the
  mandatory field. Outside a form, `MandatoryFieldsGate` asks for them in a window and repeats the
  write.
- Imports, web forms, the portal, conversion, merging and automatic updates do not apply them.
  Fields that decide what is mandatory cannot be mass updated.
- A field or section that a rule uses cannot be deleted. Limits: 10 rules, 25 conditions a rule,
  5 criteria a condition.

## Modules made by administrators

ADR 0025. `records/made-modules.ts` says what a made module is, `records/fixture/made` creates,
arranges and deletes them. Their snapshot starts with their names, so renaming, fields, layouts and
rules work as for any other module. `customLookups` lists the added lookup fields of the
organization; every one gives the module it points to a related list.

## Related list columns

`relatedList.columns` uses the parent module’s current revision and the layout customization
permission. The parent snapshot stores the ordered selection by list key. Multi-select lookup
keys preserve the field’s API name and case, independently of the screen ID used by layouts.
An older lower-case key is read when it identifies one lookup on the parent. A selection needs
the listed module’s name field and can contain up to 50 distinct active fields. Module metadata
carries the saved columns, filtered for the reader. If none are readable, the table uses
readable default columns or a record-ID link. Column changes are audited on the parent module.

`relatedList.sort` saves the order of a list in the same place, under the same key and permission,
for everybody who opens a page of the parent module; `sort: null` takes it away. The field has to
be active, sortable (`records/sortable.ts`) and readable for the person who saves it. Module
metadata leaves the order out for a reader who may not see the field or sees only its mask, and
after the field is deleted; the list then has the order of its default view. Renaming a field
renames it in saved orders too.

A list belongs to its relation: any module with a lookup to the parent, any of the many-to-many
relations and the history of a pick list can have saved columns and an order. Saving columns without
the one that the list is sorted by takes the order away with it.

A snapshot with a saved order cannot be read by a version of the application from before there were
orders, because the schema refuses names it does not know. Taking the last order away removes the
name, and such a version reads the snapshot again.

## Storage

Snapshots and their audit entries (who, which command, which targets, when; never values) are part
of the organization's record state and are committed in the same write queue as the records (ADR
0020). A command has been stored when it resolves. The class names still say "in memory" because
the adapter also works without a store in tests.

Saved views and each person's favourites and last used view are records of their own
(`records/view-states.ts`), not part of the snapshot.
