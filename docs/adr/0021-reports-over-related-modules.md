# ADR 0021 — Reports over related modules

- Status: Accepted
- Depends on: ADR 0020 (the in-memory engine is the only query engine).

## Context

A report read one module. The reference CRM lets a report add modules that are one step away from
its primary module. Permissions are decided per module and record, so a join must not become a way
around them.

## Decision

1. **Relations.** A report stores `related`: up to 5 parents (a lookup of the primary module) and 2
   children (a lookup of the other module that points to the primary one). The same module can be
   joined through different lookups. Reports without relations keep their stored form.
2. **Field names.** A related field is stored as a path: `Account_Name>Accounts.Industry` for a
   parent, `Deals<Account_Name.Amount` for a child. Columns, criteria, grouping, summaries and sort
   use the same path; a name without a relation belongs to the primary module.
3. **Records without a partner.** Each relation says `all` (they stay, with empty cells) or
   `matching` (they are left out), as in the reference's public help. New relations start as `all`.
4. **Execution.** The web layer reads every module through the record service with the permissions
   of the reader, and joins the answers in memory with maps built for that run. Nothing is indexed
   on write. Criteria on the primary module are answered by the record service, all others per
   joined row.
5. **Permissions.** A hidden record or link is absent, exactly like a missing one, before anything
   is grouped, counted or sorted. A hidden field is left out with a note; a condition or link on one
   gives no rows. A closed module refuses the whole report, its export and its dashboards. A report
   cannot be saved with a module or field its author may not see, unless the stored copy already
   named it.
6. **Sums.** Children multiply rows. A sum or average takes an amount once per row, as shown, and a
   note says so when one record's amount stands on several rows.
7. **Limit.** Above 250,000 joined rows the report shows a note and no figures; a partial total
   would be wrong.
8. **Matrix.** A level can carry `axis: "column"`; such levels (up to 2) follow the up to 3 row
   levels in the stored grouping, so nothing else about a report changes and no type is stored: no
   level makes a list, row levels a summary, column levels a matrix. The engine groups by all
   levels as before. Headings and subtotals are groupings of their own over the same rows, because
   averages cannot be added up. Above 200 columns the groups are listed below each other.
9. **Preview.** The builder asks for the first 20 rows after each change. They are read alone when
   no order, row condition or missing partner can change which ones they are; every figure covers
   those rows only, and the screen says so. Only the answer to the newest question is shown.

## Consequences

- A report costs one full read per module: near a second for 50,000 leads with 5,000 deals.
- Dashboards over a report count its rows, and the record list behind a figure shows the same rows.
- Relations of more than one step, many-to-many links and line items are not covered.
