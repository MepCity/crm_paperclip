# ADR 0053 — Field masking

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0042](0042-compliance-and-motivator.md)

## Context

An administrator hides the characters of a value and names the profiles that may see it. The notes
on the reference and its public help describe the settings, the exits and filters. They say nothing
about history, automation, merging, cloning, converting, formulas or imports. Those decisions are
ours; "guess" and "deviation" mark them.

## Decision

### One place

The masks are part of the access snapshot of a person. For somebody who may not see the value a
masked field counts as **hidden** in `fieldAccess()`. Code that never heard of masks therefore leaves
the field out, and only the places that show values put the mask in. A new way out is safe by
default. `field_masking` holds one row per organization; writing it raises the access version.

Order of the rules: withheld or hidden by permission (no mask, the field is absent), then read-only
(the mask is shown, nothing can be entered), then the mask. Stored field encryption does not exist
in this application, so there is nothing to order against it.

The browser never gets the value unasked, not even for people who may see it: their pages carry the
mask and an eye. `POST /crm/v2.2/{module}/actions/unmask` gives the values of up to 200 records and
notes person, field and records in the audit log before it answers.

### Settings

Text, e-mail, phone, URL, date, date and time, number, decimal, long number and currency fields, up to 20
per module. Whole value, the first or last characters (3 at least), or one side of an e-mail address.
Administrators follow the list of profiles like everybody else. A profile made later sees the mask.

Not maskable: name fields; calculated, numbered and read-only fields; the times of activities and
plan dates of projects; discounts and adjustments of documents; columns of subforms (**gap**: the
reference masks them).

A field that a validation, layout, canvas or wizard rule decides by cannot be masked, and a masked field
cannot be used in such a rule. A conversion may copy a masked field only into one masked for the same
profiles.

### Paths

| Path | Only sees the mask | May see the value |
| --- | --- | --- |
| Record page, lists, boards, related lists, quick view, search results, duplicates | mask | mask, eye |
| Filter, sort, group, views, duplicate check by the field | refused, not offered | works |
| Global search by the value | finds nothing (deviation: safe) | finds it |
| Formulas, totals and copies that would tell the value | absent | shown |
| Timeline, feed | mask | mask |
| Reports | mask in columns; no filter, group, total | covered until "Show masked data", noted |
| Dashboards | field left out | figures; lists are covered |
| API, bulk, queries, feeds for programs | exit "API" | exit "API" |
| Client scripts, functions, custom links, webhooks | exit "other services" | same |
| Exports and files | exit "Exports" | exit "Exports" |
| E-mail and document templates, mail merge | mask | mask, unless switched off |
| Texts of rules, notifications, tasks, circuits | mask or absent | mask |
| Approval and review card | mask | mask |
| Portals (customers and partners), whatever the visitor | mask | – |
| Kiosks | mask; cannot be stored or compared | same |
| Backup of all data | refused | complete |
| Import | cannot match by the field | works |
| Mass e-mail | records count as having no address (guess) | works |
| Macro (ADR 0055), as its runner | does not write the field or show the value it would write; no address | works |
| Sandbox | as in production, by the profile there | same |

Exits: "by permission" (default), "always masked", "not at all"; "without a mask" for all three is a
choice the page warns of. Where one way runs inside another the stricter rule holds. Work for nobody
has nobody's permission. Values outside: `*`, `1600-01-01`, `101010101`.

### Writing

A mask that comes back in an update leaves the value alone; a clone and a conversion take the real
value of the source; everywhere else it is refused. In forms a mask cannot be edited, only emptied
and replaced. Mass update of a field one cannot see is refused.

### Where a value can still be read

The settings page lists these, so that none is a surprise:

- Functions, also those a circuit calls, copy the real value into other fields; mask those as well.
  A workflow that would copy a value into a field more people can read stops with a reason in its run
  instead, because anybody who may change the record can start it. The mapping of deal registrations
  is checked like the conversion mapping, on both settings pages.
- Portal accounts keep and show the address they sign in with.
- Reviewers of a deal registration see that a record with the same address or number exists.
- Sent and received mail, notes and files keep their contents. Mail to a masked address is sent by the
  server to the real one.
- Import files, earlier exports and earlier backups.
- A unique field refuses a value that exists. Opting an address out marks every record that has it.
- Workflows, approvals and blueprints may decide by a masked value; the result is visible.
- Unit prices are copied to the lines of documents. The price book of a new line is refused to people
  who only see the mask of the unit price, because the result would tell it.
- Group names and figures of a dashboard show the value to people who may see it, without a note in
  the log. So do programs, exports and pages opened over plain HTTP, where a browser cannot be told
  from a program.
- Figures worked out from a value (expected revenue, shares of a deal team, forecasts) are shown as
  they are to people who may see the value; for everybody else they are absent.
- An input of a kiosk that starts with the value of a field carries it to people who may see it.
- Applying a change to later occurrences of an activity leaves out fields one cannot see.

### Sandboxes and copied configurations

A sandbox can hold production's records, so production's masks hold in it at every moment, as its
compliance settings do (ADR 0043). Who may see a value is decided by their profile in production,
because inside a sandbox they could give themselves another. The settings page is closed there. A copy
of the configuration for another organization brings no masks; the receiver keeps its own.

## Consequences

Without masking the snapshot has no masks and every check is one missing map. The path table is
tested in `apps/web/src/server/masked-paths.int.test.ts`; a new way out gets a row there.
