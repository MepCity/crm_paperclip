# ADR 0032 — Functions written by administrators, and schedules

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0010](0010-job-queue-and-worker.md), [ADR 0013](0013-automation-rule-engine.md),
  [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md)

## Context

An administrator writes a function in the browser. It runs on our server: as a test, on a schedule,
as an action of a workflow rule, later from a custom button. The author is trusted to administer the
CRM of one organization, not to reach the server, the database or another organization. A stolen
administrator session must not reach them either. A mistake such as an endless loop must not stop the
application for everybody.

The reference CRM offers a scripting language of its own, JavaScript, Java and Python.

## How the code could run

| | A. JavaScript engine in WebAssembly | B. A small language of our own | C. Node's own engine |
| --- | --- | --- | --- |
| What | QuickJS compiled to WebAssembly | Parser and interpreter in this repository | `node:vm`, or a V8 isolate as a native add-on |
| Reach of the code | Nothing but the functions we put in. Engine memory is one WebAssembly buffer; a bug in the engine stays inside that buffer | Nothing but what we interpret | `vm` is documented as no security boundary: one object of ours is a way out through its constructor. An isolate is a boundary, but shares the process and needs a native build |
| Endless loop, memory, recursion | Limits for time and depth inside, for memory outside, checked by tests | Easy in the interpreter; built-ins such as patterns need their own care | `vm`: time only. Isolate: both |
| Use for an administrator | The language most people and examples know; the reference offers it too | A language only we know, without editor help, books or examples | As A |
| Our work | A bridge of a few hundred lines | Parser, runtime, messages, manual, and every gap found later | As A plus a build per platform |
| Dependencies | Two MIT packages, about 1 MB, no install script | None | None, or a native add-on tied to the Node version |

B is as safe as A in principle, but the safety would be ours to prove, and it is far less useful.
C fails on safety (`vm`) or on operation (add-on). **A is chosen**, with QuickJS-ng.

### Where the engine runs

A worker thread and a process of its own were both tried. A run in a thread took 20 ms and a run in a
process 48 ms, both including the start of the engine. For 28 ms the process gives a second wall
that the thread cannot: it shares no memory with the application, a crash of V8 ends only itself, it
is ended from outside whatever it does, and Node's permission model closes files, network, processes,
threads and add-ons for it. **Each run gets its own process.** It is not kept for the next run, so
nothing can be left behind for somebody else.

## The walls, from the inside out

1. **The language.** The code sees the JavaScript standard library, `crm`, `log`/`console` and
   `context`. There is no `require`, `import`, `process`, `fetch` or timer. Everything that crosses
   the border is a JSON text, so neither side ever holds an object, function, error or promise of
   the other. A constructor or prototype found by the code belongs to its own engine.
2. **The engine.** WebAssembly memory with a fixed maximum, set for the process: the limit built into
   the package does not hold in this version (a test with 1 MB got 1.6 GB). Nothing the module
   imports opens a file or a connection.
3. **The process.** `node --permission` with read access to the engine's own files only, and an empty
   environment except the time zone. It holds no secret, no database address and no session. Node
   closes the network here only from version 25 on, so functions do not start on an older one.
4. **The application.** It treats the process as hostile: every request is parsed and counted again,
   and lines over the limit end the run.

## Limits of one run

| Limit | Button, kiosk, related list, signal, automation, circuit and editor test | Schedule |
| --- | --- | --- |
| Computing time, excluding time waiting for requests | 10 s | 120 s |
| Total time | 30 s | 15 minutes |
| Engine memory | 64 MB | 128 MB |
| Requests, including writes and calls to other functions | 5,000 | 100,000 |

Tests of schedule functions use the editor limits because the editor waits for the result in its
web request. A kiosk step can set a shorter wait. Both groups have a 256 KB stack, 10 levels of
nested function calls, a 64 KB or 1,000-line log, a 64 KB result, 100 KB of code and 64 KB of
editor-supplied arguments. A request can be 256 KB and its answer 4 MB. Searches and related lists
default to 100 records per page and accept up to 200.

The engine checks time while it computes; the application ends the process if it does not answer in
time. Two interactive and two short background runs can execute per process, with one short
background run per organization per process. Schedules have one separate slot per process and
one active run per organization across workers. The worker renews the job lease during the run.
Shutdown or loss of the lease stops the engine and lets any record write already in progress finish.
The process has a low priority, and the application yields between requests. Other background runs
wait on the job queue. A person who finds the interactive slots full is asked to try again.

A stopped run keeps what it had changed before, like every failed run. The log says how far it got.

## Records

`crm.get`, `crm.search`, `crm.create` and `crm.update` go through the same record service as the
screens, with the access snapshot of **one named person**. Field permissions, sharing, validation,
layout rules, approval and record locks and blueprints hold because nothing goes around them. There
is no delete: a loop with a mistake would empty a module.

- `crm.search(module, { perPage: 200 })` and
  `crm.related(module, id, relatedModule, { field, page, perPage, fields })` return
  `{ records, more }`. A related read requires access to the parent and follows a lookup on the
  related module. Give the lookup's API name as `field` when more than one visible lookup targets
  the parent module.
- For `crm.create` and `crm.update`, a single-target lookup accepts an ID string or an object
  with `id`, also in subform rows. A lookup with several targets requires `{ id, module }`.
- A write starts workflow rules and connected workflows. With `{ trigger: [] }` as the last argument,
  `crm.create(module, fields, options)` and `crm.update(module, id, fields, options)` start none of
  them; `{ trigger: ["workflow"] }` is the same as no option. Everything else, such as history,
  validation and rights, stays as it is. Client scripts and widgets cannot use the option.
- `crm.update` keeps what others changed since the run read the record, as for a widget ("Two people
  at once" in ADR 0034); a field both changed is refused with `record_changed`. `crm.related` counts
  as reading too. `{ seen: record }` as the last argument names another reading, `{ seen: null }`
  writes over. What an event handed to the
  function as an argument was not read by it and is not compared.
- `crm.users()` returns `{ id, name, email, active }` for each person in the user's directory.
  People limited to picking subordinates see themselves and their subordinates. An unrestricted
  directory also shows former members as inactive, using the users API's name and email rules.
- `crm.call("Api_Name", { argument: value })` runs the same organization's latest saved
  code in any category. Calls share the original person, context, limits and log. The callee uses
  defaults for omitted arguments and rejects mismatched types. The call returns the callee's
  result as a JSON value, including when the callee uses `await`. The caller can catch a callee's
  error. Uncaught errors with source lines identify the callee. Calls in code do not prevent a
  function from being deleted. A later call to that name fails with a function-not-found error.

| Started by | Acts as |
| --- | --- |
| Test in the editor | whoever presses Run |
| Schedule | its owner, the administrator who saved it last |
| Workflow rule | the administrator who put the function into the rule |
| Button (entry point only) | whoever presses it, with their own rights |

The person is looked up when the run starts, not when it was planned. If they left the
organization, or are no longer an administrator where one is needed, nothing runs: the run is stored
as failed with that reason and the schedule is switched off. Another administrator becomes the owner
by switching it on.

**Who may write.** Only people with the administrator profile see, write, test and choose functions.
The right to manage automation is not enough: a rule manager can keep a function that is already in
a rule but cannot add or change one.

**Chains.** A function's writes carry the chain of ADR 0013 with the step `function:<id>`. A rule has
one turn per chain, and a function too, so function → rule → function ends. The limit of 100 runs per
original change covers rules started from functions as well.

**Not included: web requests.** The webhook sender checks and pins addresses, but it does not return
the answer, and a function that can both read records and send them anywhere needs its own decision
about approval and secrets. Nothing is offered instead; a rule's webhook action still exists.

## What is stored

Code, versions, arguments, logs and results stay in tables with tenant row security and appear only on
the administrators' pages. They are not in the audit log, the job payload or the server's own log.
Values of arguments whose name says they are secret (password, token, key and the Turkish words) are
stored as `•••` and replaced in the log, the result and the error text, as text and as number; one or
two characters are replaced where they stand on their own. This catches a value printed
as it is, including arguments received by called functions. Runs are kept 90 days, the last 100
versions of a function.

Saving checks the syntax and makes a new version when code or arguments changed. Restoring an old
version makes a new one too, so nothing is lost.

## Runs

`function_runs` is both the history and the claim: a run goes from `queued` to `running` in one
claim transaction, so whoever comes second does nothing. An expired lease does not replay
`function_run` because some of its writes may exist. The run is shown as interrupted. The sweep
uses the source's total time and a finishing allowance for runs left without an active job.

A rule's function runs after the rule, on the queue: saving a record does not wait for it. The rule's
log says it was handed over and turns to failed if the function fails.

A run keeps the category its function had when it was called. The analysis page counts runs by hour or
day of the reader's clock, category and source. Runs go with their function, but
`deleted_function_runs` keeps time, category, source and result of each, without anything personal,
for the same 90 days. Runs of functions deleted before that table existed are not known.

## Schedules

- Times are wall-clock times of the **organization's** zone, whoever saved them. Changing the zone
  moves the times still to come.
- **Clock changes.** Daily and longer rhythms keep the time of day. A time that a clock change skips
  moves on by the length of the gap (02:30 becomes 03:30); one that happens twice runs the first
  time. "Every n hours" counts real hours.
- **Month ends.** Monthly on the 29th to 31st runs on the last day of shorter months and returns to
  the chosen day after that. Yearly on 29 February runs on the 28th in other years.
- **Once per time.** The due job locks the schedule, stores the run under the unique key (schedule,
  due time), queues it and plans the next time in one transaction. Two workers or a restart find that
  the time has moved and do nothing.
- **After a stop, one run makes up for all missed ones.** It starts as soon as the server is back and
  shows the time it was planned for; the next one is the first regular time after now. While a
  schedule is switched off nothing is missed.
- "After n times" counts runs that were made. "On a date" includes that day.

## Languages

Only JavaScript runs. The other languages of the reference are listed and cannot be chosen, with the
reason. Its own scripting language is not imitated.

## Open

- A schedule cannot give values to arguments; their default values are used.
- Functions are not offered after blueprint transitions or on wizard buttons; a workflow rule, a saved
  action it uses, a circuit ([ADR 0038](0038-saved-actions-connected-workflows-circuits.md)), a
  custom button or a kiosk (`packages/core/src/kiosks/README.md`) can start one.
- Nobody is notified when a schedule switches itself off; the list and the failures show it.
- The engine is a dependency to keep current: a bug in it stays in its memory, but may give wrong
  results.
- A bug in V8's WebAssembly together with one in the permission model would reach the server account.
  Containers around the whole application remain advisable.
