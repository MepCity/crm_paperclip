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
| An owner who may not edit | Shares all the same: the profile of whoever receives the record limits what they do with it |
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
only invited to are left out. One step means that the tasks of a project behind a shared account, or of a
project that is shared itself without the box, stay closed; its milestones and time logs are part of
the project, like notes.

The dialog offers the people that the profile setting "only list subordinates" leaves in every list
of users, and those who have the record already.

## Nothing outlives a share

What somebody does with a shared record must not leave them, or anybody they choose, more than they
have by their own rights when the share ends. "Own rights" are those without any share.

- **Links.** A link opens a record through the one it points to. When somebody without full access of
  their own changes such a link, the record keeps what they could do themselves with it (`$linked`,
  `fixture/link-caps.ts`), and nobody gets more through that link than that. It is worked out at the
  end of every commit, so the page, mass update, import, the API, functions, and the merge of the
  records pointed to are one case. A new link by somebody with full access opens again. A new record
  has no limit: there is nothing in it that its maker did not write.
- **Teams of deals.** Only who could share the deal changes its team (ADR 0049).
- **Projects.** The members of a project may read it, so a share does not allow changing them. A task
  put into one's own project follows the rule of links.
- **Territories.** Giving a record a territory by hand needs the right to edit without the share. A
  value that a territory rule reads can still be changed by an editor; the rule is the organization's.
- **Appointments.** An appointment opens the record it is about to its owner only when whoever made
  the link could open that record without a share.
- **Conversion.** With an edit share a lead is converted only into records of its owner, because its
  notes and files move there.
- Campaigns give no access to their members' records, so joining one changes nothing.
- Portals belong to contacts, not to members: a share neither opens nor closes anything there.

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
