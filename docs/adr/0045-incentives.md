# ADR 0045 — Incentives

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md),
  [ADR 0042](0042-compliance-and-motivator.md)

## Context

Sales people earn incentives by plans. The screens of the reference were not seen; its public help
describes the seven steps of a plan and what follows from them. What it does not say is marked
"guess" or "own addition".

## Calculation

- `calculate.ts` and `ratio.ts` are pure. Every step is an exact fraction of whole numbers and is
  rounded once, at the end, half away from zero, to the decimals of the home currency.
- A tier includes its lower bound: exactly 10,000 reaches the tier from 10,000 (guess).
- Structures: fixed; tiered fixed (the value of the tier reached, for the whole amount); differential
  (every slice by its own value); prorated differential (an amount is paid by the used part of the
  tier). At most four tiers.
- A sale in another currency counts at the rate of its record and is rounded before it is used. Plans
  are in the home currency (deviation: the reference lets a plan name a currency field).
- Products are paid by set. A fixed amount is paid per piece.
- A quota runs by fiscal month, quarter, year or the whole plan. Its bounds are percentages of the
  target: one amount for everybody or the person's target in Forecasts. It asks for approval once the
  target is reached or the period is over.

## Following the records

A run compares what every sale earns now with what is booked and adds the difference. It adds nothing
up on the way, so a second run, a second process or a lost message neither pays twice nor leaves
anything out. One advisory lock per plan orders the runs; a unique key per plan, recipient and sale
stands behind it.

- A write only asks for a run a few seconds later, one for all writes until then. The worker also
  looks once a minute, which covers restores and lost messages.
- The day of a sale is the moment it met the conditions, found by taking back the history of its
  fields, or a date field (own addition). It must lie within the calendar of the plan, in the time
  zone of the organization.
- Records that met the conditions before the plan began earn nothing.
- **Adjustment**: within the window a changed sale gets an entry with the difference. After it nothing
  changes. **Clawback**: the incentive goes back to zero when the record no longer meets the
  conditions, when it meets conditions of its own, or never. A deleted record counts as not met.
- The clawback needs approval by default; the plan can switch that off, which is what the reference
  always does (deviation in the default).
- With a new owner the incentive moves, unless that of the first owner is fixed by then: a sale is
  never paid twice (guess).

## Entries, approval and payment

- An amount is never rewritten. A trigger refuses it for entries and payments, and the application's
  role cannot change or delete the history and the decisions.
- One approval decides all open differences of an incentive together. An approver who looked at an
  older amount has to look again. A payment entry exists only after the approval; it can be below
  zero. No money moves.
- Steps name users, roles or groups, in order or at once; one step or all; one member or all. A seat can be
  handed on. Nobody approves or pays their own incentive unless the plan says so; where nobody else
  is left, administrators decide.
- A refusal ends the approval and stays: it is not asked for again by itself. A manager of plans can
  submit it again, from the first step (simpler than the choices of the reference).

## Rights

- `manageIncentives` covers plans, payments and all incentives. Others see their own and those of the
  people below them; approvers also those they decide on.
- The amount of the sale and the calculation are hidden from somebody who may not read the field.
  Names of records are never stored; they are read with the rights of the viewer.
- The area is an app of its own (ADR 0059). Its menu shows it to people who manage, earn or approve.

## Storage

Six tables, all under row level security and deleted with the organization. They hold ids of users and
records, never names of customers, so the erasure of a person has nothing to do here. Comments and
notes are free text of the staff.

The core names the kind of recipient (`recipient_kind`) and does not assume a user in the calculation, the ledger or
the tables. Partner companies earn by the same rules since [ADR 0057](0057-partner-commissions.md).

## Not built

Shared commissions and shares for managers, tables of modules made by administrators as line items,
the other choices after a refusal, mail to approvers, a list on the record, and incentives in My
Jobs. A started plan keeps its rules; the reference's help does not say what can be edited (guess).
