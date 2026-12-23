# ADR 0038 — Saved actions, connected workflows and circuits

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0010](0010-job-queue-and-worker.md), [ADR 0013](0013-automation-rule-engine.md),
  [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0032](0032-functions-and-schedules.md)

Three pages of Settings build on the rule engine: **Actions** keeps an action by itself so that many
rules can use it, a **connected workflow** follows one piece of work through several modules, and a
**circuit** puts functions and other circuits in order. Points marked *guess* are ours: the reference
says nothing about them, or it was not looked at because that would have changed the reference.

## Saved actions

- Until now an action lived inside its rule, as an entry of the rule's `actions` list. That stays
  valid and nothing is converted. A list may now also hold `{ kind: "saved", actionId }`. Rows of
  the new table `automation_actions` hold what the entry points to.
- Rules are read as before; the engine puts the saved action in the entry's place **when a run is
  stored**. A run that is already scheduled therefore ends as it began. *Guess.*
- "Make reusable" moves one entry of a rule into the table, "Copy into rules and delete" puts it
  back into every rule. The change of data can be undone at any time, rule by rule, without a
  migration down. The undo is refused while a blueprint or a connected workflow uses the action.
- A used action can neither be deleted nor change its module or kind. Both sides take the same lock,
  so a rule saved at the same moment cannot be left with an action that is gone. Should it happen
  all the same, the step fails with a reason in the execution log.
- A saved function runs with the rights of the administrator who chose it, as in ADR 0032, and only
  administrators choose or change one.
- Webhooks go through `webhook-delivery.ts` and its guard, nothing else opens a connection.

## Connected workflows

- One per primary module, a draft beside what is published. Each primary record **created after
  publishing** starts a group; what the workflow creates joins the group, and so does a new record
  that points to a record of it. `connected_records` holds the members; a record is in at most one
  group of a workflow.
- A trigger names the event (created, edited, either, one field changed), conditions on the record,
  and conditions on the connected records of other modules, for any or all of them. A condition on a
  module without connected records does not hold, also for "all". *Guess.*
- Triggers become ordinary rows of `automation_runs`, so loops, floods, crashes, retries and the log
  are those of ADR 0013. A step writes its records and its result in one transaction.
- Actions are done **for the organization**, without the rights of a person; the page says so and
  the timeline shows the name of the workflow. *Guess.*
- *Guesses*: a workflow can be switched off and deleted; a draft can be discarded; a module added by
  hand joins through a lookup; the primary module cannot be a module of records to create.

## Circuits

A circuit is a drawing of states. JSON data goes from state to state; `inputPath`, `resultPath` and
`outputPath` choose what a state takes, where its result goes and what it hands on.

| State | Does |
| --- | --- |
| Function, Circuit | Starts one and waits for its end |
| Record, User, Organization | Reads, with the rights of the run's person |
| Transition | Hands on the data, or a fixed value |
| Branch | Takes the way of the first condition that holds |
| Parallel, Batch | Runs paths side by side, or one path for each item of a list |
| Wait | For a while, or until a moment in the data; 30 days at most |
| Success, Failure | Ends the path, or the run |

### How a run survives and does nothing twice

- `circuit_runs` holds the run with a **copy of the definition**, `circuit_steps` every visit of a
  state. Changing or deleting states does not touch runs that are going on.
- One transaction locks the run, does one step, and stores the step's result, the next step and the
  job for it together. What a state starts — a function run, a run inside — is a row of the same
  transaction with a unique reference to the step. A job delivered twice finds the step settled.
- A server that stops leaves rows and jobs; once a minute runs without a job are woken again.
- Nothing can make a **function that was cut off** safe to repeat: it may have written already. The
  step fails as `interrupted`, is not tried again by itself, and an administrator decides. The states
  around it (a batch, parallel paths, an outer circuit) fail with the same reason, so their retries
  do not repeat it either.
- A wait is a row and one job with a time. No process, timer or connection waits.

### Limits

500 steps for a run, 5 circuits deep, 100 states, 10 paths, 100 items and 10 of them at a time, 128 KB
of data, 5 retries for a state, 1,000 open runs and 1,000 new ones in ten minutes for an
organization. Runs that are over are kept for 90 days. The chain of ADR 0013 goes on through
circuits, so a rule, a function and a circuit cannot start each other for ever. Except for the wait
and the items at a time the numbers are *guesses*.

### In whose name

- A rule starts a circuit in the name of **whoever published it**, a test or a rerun in the name of
  whoever pressed the button, a circuit inside a circuit in the name of the outer run's person. The
  editor and the log show the name. *Guess.*
- `manageAutomation` opens the pages. Only administrators can publish or run a circuit with functions,
  or choose a circuit in a rule or, as a saved action, in a blueprint. A run stops with `no_access`
  when its person has lost that right.
- Input and output of a run are shown to its person and to administrators only. Values whose name
  says they are secret are masked in the log, as for functions.
- Stop ends the run, what it waits for and functions that are still queued. A function that is
  running goes on to its end. Retry goes on where the run failed or was stopped; rerun starts anew.
- *Guesses*: names of states are unique; a path may end without a success state; a state may not
  belong to two paths; one failed path or item fails the whole state; a rule hands over
  `{ module, id }` and no field values.

## Left out

- The reference has a state that reads a **variable**. Variables, queries and connections are built
  on their own; the state then needs one entry in `stateSchema`, one case in `CircuitEngine` and
  one in the panel.
- Circuits have no state that calls an address: a webhook action or, later, a connection does that.
- Credits are not counted; the limits above stand in their place.
