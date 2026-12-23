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
  values. There is no formula type; the settings show it as unavailable.
- A system-required field stays required, a system-owned field stays read-only and a built-in
  length can only be made shorter. A required field has to be placed in the layout.
- One default layout per module. Array positions are the order of sections, columns and fields. A
  field outside every section is an unused field: it keeps its values and is still available to
  views, filters and imports.
- `externalCriteriaFields` are names accepted only in view criteria (for example
  `Common_Status`), outside the field list.

## Commands

`CustomizationService` takes a freshly resolved `OrgContext`, checks
`admin.moduleCustomization` (ADR 0017) before reading the payload and publishes one command at a
time: `field.create`, `field.patch`, `field.retire`, `field.restore`, `layout.patch`,
`module.patch`, `conversion.patch`, and `validationRule.save`, `.activate` and `.delete`. A field command can carry the layout that places the field.
Every command states the revision it was made for (`schemaRevision`); a stale one is refused with
`SCHEMA_REVISION_MISMATCH` (409) and changes nothing.

Before a publication is accepted, `InMemorySchemaCoordinator` checks the stored records, the
recycle bin included: values must fit a new length, unique fields must not repeat and an option in
use cannot be removed. A field that a saved view or board uses cannot be deleted. Making a field
required does not touch existing records; the next save of a record asks for the value.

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

## Storage

Snapshots and their audit entries (who, which command, which targets, when; never values) are part
of the organization's record state and are committed in the same write queue as the records (ADR
0020). A command has been stored when it resolves. The class names still say "in memory" because
the adapter also works without a store in tests.

Saved views and each person's favourites and last used view are records of their own
(`records/view-states.ts`), not part of the snapshot.
