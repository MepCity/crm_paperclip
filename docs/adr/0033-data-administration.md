# ADR 0033 — Backup, storage, sample data and admin tools

- Status: Accepted for the experiment
- Depends on: ADR 0005 (transfer), 0010 (jobs), 0017 (access), 0020 (record store)

## Context

Four pages of Settings › Data Administration read or delete across every module. They need the
whole organization, which the pages of single records never do, and three of them can lose or leak
data if they guess.

## Decision

### Backup

1. **Who:** the Administrator profile only, on the page, in every action and at the download. A
   custom profile with data management is not enough: a backup holds every record and field, whatever
   sharing and field permissions say.
2. **When:** now, every two weeks, weekly, or monthly by date or by weekday. `next_run_at` is stored
   with the schedule and the minute tick of the worker starts what is due, so a restart loses
   nothing. A run that was missed starts once, not once for every missed date. A run that is due
   while another backup is being prepared is skipped and logged. The hour, 02:00 in the
   organization's time zone, is a guess.
3. **How:** a job of the durable queue. Its worker writes into a folder named after the lease and
   renames it when it is complete, so a half-written archive can never be downloaded. After a restart
   the job runs from the beginning. Modules are read one after another: each CSV is consistent in
   itself, two modules can differ by what was written between them. Rows and files go straight to the
   disk; the ZIP writer gives the event loop its turn. A part is closed at 1 GB.
4. **What is inside:** a CSV of every module, made ones and join modules included; the rows inside
   records (subforms, line items) and links between records as own CSVs; every stored file and an
   index that names its record. Cells go through the writer of the normal export, which keeps a text
   from running as a formula.
5. **What is left out:** passwords, sessions, keys and tokens, webhook secrets and the internal
   fields of files. They are not filtered out: the backup reads records, not tables, so they never
   come near it. Also left out, and said on the page: the recycle bin, the Documents tab, e-mail and
   settings.
6. **How long:** 7 days, and only the newest five. The download checks organization, profile and
   expiry on every request and writes the audit entry before the first byte. The reference also sends
   an e-mail; without a mail account the person who asked and the owner get a notification.
7. Archives lie in `MEP_BACKUPS_DIR`, by default `backups` next to the attachments. A full disk fails
   the backup at once and removes what was written.

### Storage

1. Numbers are measured, never counted along: a counter that misses one delete is wrong for ever. The
   size of a record is that of its content in `record_store_entries`, grouped by module and owner in
   the database. The result is kept until the organization's revision changes; 50,000 records take
   well under a second.
2. A file counts once, however many records share it. An upload that no record names any more is
   shown on its own until the sweep deletes it a day later. Its user is the one who uploaded it.
3. The recycle bin is part of the total and is shown on its own, because emptying it is the only way
   shown here to free storage. The reference also offers "junk" and "untouched" records. What counts
   as either could not be seen, and a wrong guess deletes customer data for good: left out.
4. No limit and no percentage: the experiment sells no storage.

### Sample data

An organization starts with synthetic records. The reference removes its own ones even after changes
and warns about it; here a changed record is the user's and stays. A record is offered only if all of
this holds:

- the first commit of the store wrote it (`created_revision = 1`), which holds nothing but the seed;
- its id is one the seed of that module gives out, below the first id of a real record;
- its row was never written again (`updated_at` is the creation time of the store). A change that was
  taken back counts as a change, and a restored record is a new row;
- nothing that stays refers to it: records (the recycle bin too), links, tags, blueprint states,
  waiting events, approvals, feeds, web form submissions, cadences, journeys, portals and drafts.
  What stays protects what it names in turn, until nothing changes.

Without a database none of this is known, so nothing is offered. The removal looks everything up again
inside the store's write queue, is one commit, does not use the recycle bin and starts no workflow
rules of deletion.

### Admin tools

1. Templates, custom views, workflow rules, reports, roles, profiles and web forms, filtered by
   criteria that all have to hold. Ready-made items are not listed.
2. The page needs data management; each feature also needs the right of its own page.
3. Lists and deletions go through the service of the feature. The tool adds only who made an item and
   when it was last used. An item that something refers to is listed as "in use" and cannot be chosen:
   a template in a rule or cadence; a role with users, subordinates, open invitations, groups, sharing
   rules or shared templates; a profile with users or open invitations; a web form with submissions nobody
   has decided.
4. A deletion sends the criteria again. An item that no longer meets them, because somebody used it in
   the meantime, stays and is named.
5. Everything is deleted for good except reports, which go to the deleted reports like everywhere else.
   `admin_tool_deletions` keeps the history by feature and time; the audit log gets an entry too.

### Imports and exports of the last seven days

Their history and the export files (ADR 0005 §3, ADR 0020) are copies next to the records, so:

- **Permanent deletion** (one record, or emptying the bin) removes the stored export files of the
  modules concerned: a file is not searched for the record, it goes as a whole. The names of deleted
  records can still stand in files of *other* modules that referred to them for at most seven days.
  Backups keep them for the same time. An export of the module that is running then ends without a file.
- **Erasure of a person** (ADR 0042) is stricter: the files of every module go.
- The history itself holds no cell of a file: row numbers, field names, codes and record ids, the name
  of the uploaded file, and people by id only. Their names are looked up when the history is shown.
- **Organization:** the rows go with it (`ON DELETE CASCADE`), its files within seven days. The
  application itself deletes neither organizations nor users today.
- **Backup** does not contain the history or the files, and the storage page does not count them, as
  with the backups themselves.

## Consequences

- "Last used" of a workflow rule is its last run; of a view or report the last time anybody opened it.
  Both begin with the day the application started to store them.
- A backup cannot be restored by the application, and the page says so. The CSVs can be imported
  module by module. Recovery after a failure is the operator's job, with the commands of
  [Backup and restore](../ops/backup-and-restore.md): those hold the whole installation.
- An archive of another format, or a second place for it, needs a new `BackupPart` kind and nothing else.
