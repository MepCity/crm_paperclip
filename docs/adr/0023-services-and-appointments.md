# ADR 0023 — Services and appointments

- Status: Proposed (stays on its own branch until the owner decides)
- Depends on: ADR 0010 (jobs), ADR 0017 (access), ADR 0020 (record store), ADR 0022 (module factory).

## Context

The reference offers services that customers book as appointments. Its empty forms, the two
preference pages and the public help were seen; a filled list, a record page and most refusals were
not. Everything marked *assumption* below was not seen.

## Decision

1. **Modules.** `Services__s` and `Appointments__s` are ordinary fixture modules, built like Vendors
   and Price Books. The rules of a booking are in `records/booking.ts`, shared by server and browser;
   the server decides.
2. **Existing organisations.** Migration 0090 adds the modules to stored profiles: services follow
   Products, appointments follow Meetings. Completing, rescheduling and cancelling are three profile
   permissions of their own.
3. **When a service can be booked.** Its days and times are those of the organisation's zone and lie
   inside its business hours and outside its holidays. A period a member marked as unavailable
   always refuses. All comparisons are made on instants, so a clock change never stretches or
   moves a booking. The booker sees the times in their own zone.
4. **One member, one appointment.** Two appointments of one member may not overlap; the second gets
   a refusal that names the start time. What the reference does is unknown, so this is an
   *assumption*. The check runs inside the serialized write of the organisation: of two requests at
   the same moment exactly one succeeds. Meetings and calls do not block a booking (*assumption*).
5. **Who gets it.** Without a chosen member the booker gets the appointment if they provide the
   service and are free, otherwise the first free member (*assumption*).
6. **After booking.** Duration and service stay as booked. A new start is a reschedule: it needs a
   reason (By Customer, By Team — *assumption*) and a note, at most ten times, with a history.
   Cancelling needs the same. A completed or cancelled appointment cannot be changed.
   Completed, Overdue and a service's state follow the clock and are computed when read.
7. **Closing a service.** Temporarily unavailable ends by itself; not in use stays until it is
   brought back. Appointments already booked stay, or are cancelled together with the retirement in
   one atomic write. A service with appointments cannot be deleted (*assumption*).
8. **Preferences** belong to the organisation and need the permission for module customisation. With
   "read the record it is for" on, the member of an open appointment may read that one record.
9. **Elsewhere.** Appointments show in the calendar, in the activity cards of leads, contacts,
   accounts and vendors, in reminders (to the member) and in the Workqueue.

## Deliberate differences

- No e-mail goes to the customer; every window that would send one says so.
- A completed appointment does not create a deal. The help mentions it, the preferences did not show it.

## Open

- The reference's states, reasons, filled list and record page.
- Public booking pages, and appointments in the calendar's `.ics` export.
