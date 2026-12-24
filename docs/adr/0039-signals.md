# ADR 0039 — Signals

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0013](0013-automation-rule-engine.md), [ADR 0017](0017-profiles-roles-sharing.md),
  [ADR 0020](0020-durable-record-store.md), [ADR 0032](0032-functions-and-schedules.md)

## Context

The reference tells the owner of a record at once when a customer does something: a missed call, an
answer to a campaign, a new case, or an event another program reports. An administrator chooses the
sources, a person hides what they do not want, and the bell counts them. What was neither seen nor
documented is marked "guess".

## One bell

- A signal is a notification of the kind `signal`. The bell, its number, "seen" and "read" are the
  ones of every other notification; there is no second list, poll or badge. The panel got a tab for
  signals only and a button with the choices of the person.
- The row of a notification holds only the number of its signal. The content is read when somebody
  looks, so nothing has to be corrected afterwards when rights change.
- Mentions stay the notification they were. The signal of a web form takes the place of the notice a
  form can send to the owner: with the signal on, nobody hears twice.

## Sources

- Web forms, portals, appointments, calls, cases, campaign answers, cadences, notes and custom ones.
  They are recognised from the write of a record (the observers of ADR 0020), wherever it came
  from: page, API, portal, booking page or rule. Imports raise none.
- Off at first: case comments, and every signal the reference CRM does not have (web forms, portals,
  appointments, campaign answers, cadences, notes). The page lists one of those only where it is
  on; organizations that heard of them before migration 0339 still do.
- E-mail, e-mail insights, surveys, live chat, social networks, events, webinars and business
  messages need an outside account or the tracking of sent mail. The page lists them as not
  available, with a box that cannot be ticked.

## Custom signals

- An administrator gives a label and a service; the namespace for code is made of both and never
  changes. A small picture is optional: PNG, JPEG, GIF or WebP up to 50 KB, recognised by its
  bytes, never SVG.
- `POST /crm/v2.2/signals/notifications` takes the body of the reference: up to 100 signals (guess),
  each with an answer of its own. `crm.raiseSignal` does the same from a function. Both look for the
  lead or contact with the rights of the caller. `request_id` is ours: sent again, it raises nothing.
- The message knows bold, italic and line breaks; the rest is text. Links must be http or https.
- The detail view of the reference as a widget is not built.
- Limits: 50 custom signals and three links in each (guess).

## Who hears of it

- The owner of the record the signal is about, and of the record that caused it (guess). An
  administrator can add people, roles or groups to a source. That is ours: the reference tells the
  owner only.
- Never the person whose own work raised it, and nobody who turned the source off.
- **A signal shows only to people who may see its record, the record that caused it and the fields it
  gives away.** This is asked at the delivery and again at every look: in the list, in the number, on
  the record and in the answer to "read". After a move to another owner the former one no longer
  sees the signal. The number on the bell follows the same rule.

## Delivery

- The observer does one insert, in `signals`; the row is the outbox. A job delivers all the signals
  of the last two seconds together, so saving many records does not wait for people and rights. The
  sweep of every minute delivers what a crash left.
- A key per event makes a second announcement of the same write harmless, and one signal reaches a
  person once, by a unique index.
- Signals are deleted with their notifications after 90 days (guess).

## Other places

- Leads and contacts show their signals in the timeline under "Interactions"; those of cadences are
  its follow-ups (guess). The reference was seen to have that tab on contacts only.
- Scoring rules of leads and contacts count booked appointments, new cases and custom signals.
  Every custom signal is counted once on its record, also before a rule asks for it, and the count
  stays when the signal itself is cleaned up.

## Rights

The page, its actions and the API ask for the permission to manage automation, on the server too.
Each change of a source or a custom signal is in the audit log.
