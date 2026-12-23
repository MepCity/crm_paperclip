# ADR 0035 — Variables, queries, connections and the page about the REST API

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md),
  [ADR 0032](0032-functions-and-schedules.md)

## Context

Functions could reach records and nothing else. The reference gives their code values kept outside
the records, stored questions and access to other services, each with a page of its own under
Developer Hub. What was neither seen nor documented is marked "guess".

## Variables

- A group "General" that every organization has, ten more groups, 25 variables in each, and the
  thirteen types of the reference. The type and the group stay as they were made.
- A value is stored as one text in one form per type; a value that does not fit is refused, never
  changed silently. Code gets numbers and yes/no as such. A long integer stays a text there, as it
  has more digits than a number of the language keeps.
- **Only the administrator profile reads or changes them**, on the page and through the REST API,
  because a variable often holds an access key. Two doors stand beside that:
  - `crm.getVariable` works in every function, whoever it runs for: an administrator wrote the code.
    `crm.setVariable` counts as a change and needs a run for an administrator.
  - `${Variables.Api_Name}` in e-mail templates works for variables an administrator opened to
    templates. The reference has no such switch; without it every member could read every key by
    writing a template. The form switches it on, except for names that sound like a key or password.
- A value read under such a name is masked in the log and the result of a run. The audit log names
  the variable, never its value.
- A page of values of one group can be saved at once, all or none.
- REST: `GET`, `POST`, `PUT /crm/v2.2/settings/variables`, `GET`, `PUT`, `DELETE …/{id or API name}`
  and `GET …/settings/variable_groups`, in the form of the reference.
- Deleting or renaming one warns with the functions and templates that name it (a search in their
  text), and does not refuse (guess).
- Open: texts of workflow rules and web hooks do not know variables.

## Queries

- The text is the query language of the reference: `SELECT … FROM … WHERE … GROUP BY … ORDER BY …
  LIMIT …`, with `{{name}}` for a value given at the run. Our own parser turns it into a tree of plain
  values; the record engine answers the tree. **No part of a text becomes SQL.** A simple text can
  be edited as a form too; the text is what is stored.
- A query runs with the rights of the person who tests it or whom the function runs for, for every
  record and every field, on related modules too. A field somebody may not see is an unknown field:
  the message does not tell that it exists.
- Limits: 5 seconds, 2,000 rows (200 without `LIMIT`), 1 MB, 50 fields, 25 conditions, two related
  modules by a path such as `Account_Name.Industry`, 200 queries for an organization, two runs at a
  time. The runner gives way to other requests every few milliseconds, also over 50,000 records.
- Conditions meet empty values as the filters of lists do: `!=`, `not in` and `not like` are true for
  them. Empty values come last in every order (guess). Sums of money are in the home currency.
- `crm.query("Api_Name", { name: value })` reads in a function and counts as one record request.
- Only administrators keep queries. Other databases as a source are not offered.
