# ADR 0055 — Macros

- Status: accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0051](0051-unsubscribe-and-mass-email.md), [ADR 0054](0054-record-sharing.md)
- Scope: "Run Macro" on records and lists of leads, contacts, deals and custom modules: create, share, run, delete.

## Decision

1. **A macro is a list of actions somebody starts by hand**: one e-mail from a template, up to three field updates, up to three tasks. Deals have no mass e-mail, so their macros have no e-mail. Nothing starts a macro by itself.
2. **No second engine.** Field updates and tasks go through the action code of workflow rules (`performRecordAction`), the message through the template writer, daily limit, opt-out and compliance checks of mass e-mail. An address that several records of a run have gets one message.
3. **Order**: e-mail, field updates, tasks. The updates of a record are written together, and one by one if the record refuses them together. An action that fails does not hold up the others.
4. **It runs as the runner.** View and edit permission of the module, visibility of each record, edit level (also of a record shared for reading), field permissions, record locks and validation rules are always the runner's own.
5. **What the creator lends.** The documentation lets people run a shared macro without the permissions needed to create one. So the creator lends exactly two things, while they are a member and still have them: the tools for many records (mass update, mass e-mail, creating tasks) and the text of the template. A runner who has the tools needs nobody's.
6. **A field the runner cannot see** has neither a name nor a value in any answer. The same holds for one whose mask the runner cannot lift (ADR 0053): the macro does not write it, its address gets no e-mail, and texts carry the mask.
7. **Creating** needs mass update, creating tasks and, where the module has it, mass e-mail. Only the creator changes a macro. The creator deletes it; an administrator may once the creator has left.
8. **In the background, once.** A run keeps its own copy of the actions, so changing or deleting the macro does not touch it. Each record and action has a mark that is stored in the same transaction as the change; the e-mail is counted, written to the outbox and settled in one transaction. A run that goes on after a restart skips what is marked. Rights are read again every 25 records.
9. **Results** per record and action are for the runner alone and are kept 90 days. The runner can stop a run; what was done stays. Erasing a person empties the record of the result row.
10. **Where**: "Run Macro" opens a submenu with the macros of the module, "Create Macro" and "Manage Macros"; without a macro only the first. The pages stand under `settings/macro?module=…`: list, one macro, and the form for a new or changed one. They are for everybody who may open the module, so they show no setup navigation. The list also has the macros others share and the runs of the last 90 days, which the reference has no place for.
11. **A click on a macro asks first**: a window says what it will do to how many records, because a run cannot be undone.
12. **Tasks** are due some days or months after the run (two days unless changed) and can carry a reminder counted from the due date. `dueUnit` and `remind` are optional parts of the action of workflow rules; without them it means what it always did.
13. **Sandboxes**: macros can be made and run there but send nothing. They are personal and are not copied.

| What is gone | What happens |
| --- | --- |
| Creator left | Others still run it, with what their own profile allows |
| Template deleted, inactive or closed to both | The e-mail is refused, the rest is done |
| Field deleted | That update is refused, the rest is done |
| Owner of the task left | That task is refused |
| Module closed to the runner, or the runner left | The run stops |

## Guesses

The public documentation of the reference leaves these open: the order of the actions, that one failure does not hold up the rest, 500 records per run, which fields can be chosen (those that mass update can write), the exact meaning of running without the creating permissions (point 5), how the reference asks before a run (point 11; nothing was run there to see it), where "Cancel" of a new macro leads (the list of macros), the days a reminder offers, and that an e-mail needs only the record to be visible, as mass e-mail does.

## Consequences

- Without a connected mail account the e-mail of a macro is refused with that reason.
- A person with macros that lend tools keeps lending them until the macro is deleted or their profile loses them.
