# ADR 0054 — Sharing one record

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0020](0020-durable-record-store.md)

Somebody opens one record to people who could not open it otherwise. The rules come from the
reference's public help pages; what they leave open is marked "guess".

## Rules

| Subject | Rule |
| --- | --- |
| Private | At most 10 users, 5 roles and 5 groups, each with a level of its own |
| Public | Everybody whose profile opens the module, at one level, without related records |
| Levels | Read; read and write (not the owner, not deleting); full |
| Who shares | Full access of one's own and the profile's Share permission for the module. What came through a share does not count, so nobody passes a record on |
| Where | Only while the default of the module is private or public read; never for activities, linking modules and records that belong to another one |
| Together | The highest of all sources counts; the profile, field permissions and record locks still apply |
| Mass sharing | There is none, as in the reference |

## One place

`createRecordAccessChecker` already asks a grant for access that comes from the record itself (projects).
A share is one more grant there: `fixture/record-shares.ts` answers the level for a record, and lists,
counts, search, reports, exports, queries, functions, notes and attachments follow without code of
their own. The shares of an organization are turned into an index per viewer once per service, so a
list asks one map per record.

Related records: with the box a member also opens the records that point to the shared one through a
lookup field, one step, and never more than the person who shared can open now. The rights of that
person are read through `installSharerAccess`; without them, or when the person has left, related
records stay closed. Products, campaigns, contact roles, closed activities and the meetings somebody is
only invited to are left out.

The answer for one record and the rows of a list now carry `$access`, as ADR 0017 asks; the browser
never got it before and offered Edit on records that can only be read, also through sharing rules.

## Data

- No table. Entries of kind `record_share` in the record store, one per shared record: type, members
  with level, box, who shared and when, and a revision that refuses a change made on an old state.
  Organization isolation, backup and deletion are those of the store; an erased person is taken out.
- Migration 0314 adds the notification kind `record_shared`. New people of a private share hear of it
  when the box is ticked; the notice carries the module but not the name of the record.
- The timeline and the audit log tell with whom, at which level and who took it back.
- Two ready views, "… Shared by Me" and "… Shared to Me", exist while the module allows sharing.

## Guesses

- Shares stay through a change of the owner and through the recycle bin; they end with the final
  deletion. A clone gets none, a merge keeps those of the master, a conversion carries none over.
- When the module becomes public read and write, the shares are kept but have no use; they count again
  when it is closed again.
- A lock does not stop sharing. A person who left keeps the direct shares they gave alive. What was
  shared with them by name ends, so coming back opens nothing again; the timeline tells it.
- "Shared to Me" includes records that somebody else made public.
- Appointments of a shared record are not opened with it.
