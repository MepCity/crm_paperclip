# Backup and restore of an installation

For the person who runs the server. Two commands copy a whole installation, all organizations
included, and bring it back:

```sh
pnpm installation:backup  --to <folder on another disk>
pnpm installation:restore --from <folder of one backup>
```

This is not the page Settings › Data Administration › Data Backup. That page gives an administrator
the records of one organization as CSV files (ADR 0033); nothing can be restored from it.

## What a backup holds

| Part | Content |
| --- | --- |
| `database/` | Every table of every organization as compressed text: records, recycle bin, history, users and password hashes, profiles, roles, sharing, custom fields and layouts, workflows and waiting jobs, mailboxes with their messages and what waits to be sent, templates, drafts, chats, feeds, portals, web forms, consents and erasures, Motivator, incentives, sealed secrets |
| `files/attachments/` | Every uploaded file: attachments, Documents with all versions, files and images of fields, of templates, of drafts and of messages written here |
| `files/backups/` | The archives of the Data Backup page that can still be downloaded |
| `files/exports/` | The CSV files of the export history, and the documents of mail merges, that can still be downloaded |
| `manifest.json` | Row counts, checksums, migration level, rights and row level security as text, names of the settings |
| `manifest.sha256` | Checksum of the manifest; written last |

These three folders (`MEP_ATTACHMENTS_DIR`, `MEP_BACKUPS_DIR`, `MEP_EXPORTS_DIR`) are the only places
where the application keeps files outside the database.

**Not in it. Keep these yourself:**

- **Values of settings.** The manifest names them and says which were set. Keep `APP_SECRET`,
  `SECRET_BOX_KEYS` and `SECRET_BOX_ACTIVE_KEY_ID` (`.env.local` or your secret store) in a password
  manager, apart from the backup. Without them the secrets of connections, the sign-ins of mailboxes
  and the second factors of users are lost for good, consents and blocked addresses are no longer found by e-mail address, and
  everybody has to sign in again.
- **Passwords of the database roles** `crm_owner`, `crm_app` and `crm_auth`. The roles are created
  when they are missing; their passwords belong to the server.
- **The application itself.** Note the commit that runs. A restore needs that version or a newer one.
- **Attachments of received messages.** The application stores their name and size; the file stays
  with the mail provider.
- **What the application only keeps in memory** and loses at every restart, with or without a
  backup: files uploaded for an import that was not started yet. The wizard asks for them again.
- Uploads that were still under way.

A backup holds customer data and password hashes and is **not encrypted**. Its folders have mode
0700 and its files 0600. Put it on an encrypted disk, or encrypt it before it leaves the machine.
`.data/` and `crm-backup-*/` are ignored by git.

## Making backups

The application may run. The command first copies the files, then freezes the database in one
snapshot (`REPEATABLE READ`), then copies the files that arrived in between. A stored file never
changes, and it is on the disk before the row that names it is committed; so the backup shows one
moment, and every file that this moment names is there. A file that was already missing or damaged
is reported by name and does not stop the backup.

Settings come from the environment and `.env.local`, as for the application. With `DATABASE_URL` the
command uses that server, otherwise the embedded one of `pnpm dev`, which may be running or not. The
connection must see all rows: the owner of the tables, or a superuser. With another user the command
fails instead of leaving rows out.

**How often:** every night, and before every update of the application. You lose at most what was
entered since the last backup; run it more often if a day is too much. Keep for example 7 daily,
4 weekly and 6 monthly backups, at least one of them on another machine. People who were erased
on request (ADR 0042) stay in older backups, so do not keep any longer than needed. The command deletes
nothing: remove old folders yourself, and any `*.partial` folder that a crash left behind.

```cron
30 2 * * *  cd <application folder> && pnpm installation:backup --to <backup disk>
```

The command ends with exit code 1 when it failed. Let cron send you its error output: warnings about
missing files go there too. A server with much data should also use the point-in-time recovery of
PostgreSQL or of its provider; the stored files then still need a copy of their own.

## Restoring

1. Install the application in the version that made the backup, or a newer one, and `pnpm install`.
   **Do not start it.**
2. Put the kept secrets into the environment or `.env.local`. With your own server set `DATABASE_URL`.
   Its user must be allowed to create databases and roles and to do what the migrations do.
3. Check the backup. This changes nothing: `pnpm installation:restore --from <folder> --check`
4. Restore, as the user that runs the application: `pnpm installation:restore --from <folder>`
5. Read the output. It ends with the numbers that were compared and with the settings that the old
   installation had and this one lacks.
6. With your own server give `crm_app` its password and set `CRM_DATABASE_URL`. `pnpm dev` does this
   itself for the embedded one.
7. **Start with `CRM_AUTOMATION=off` first.** Otherwise reminders, cadences, webhooks, functions
   and planned e-mails that were due since the backup run at once, although the old installation may
   have done them already. Sign in, look at records and files, then start normally.
8. Sessions that were open at the time of the backup are valid again, also ones that were ended
   later. After a break-in, empty the table `sessions` and `portal_sessions` before the start, and
   repeat password changes that were made since the backup.
9. **Erase people again** who were erased on request since the backup: the restore brings them and
   their files back, and the receipt of the erasure is lost with the old database. Keep a dated list
   of such requests outside the application.

The command builds the database under another name, with the migrations of the application, fills it
and compares it with the backup: rows and content of every table, sequences, migration level, foreign
keys, owners, rights and row level security. It copies the files and reads them back. Only then do
both take their place, so a restore that fails changes nothing. Newer migrations run at the first
start of `pnpm dev`; for a built application run `pnpm db:migrate` first ([updating.md](updating.md)).

It refuses

- a backup that is unfinished, or in which a single byte differs;
- a target with data. `--replace` renames the present database to `crm_before_restore_<time>` and
  moves the files into `.before-restore-<time>` in their folder. Nothing is deleted; remove both when
  you no longer need them. Stop the application before: with your own server the command only
  notices one that has a connection open at that moment;
- other keys than those of the backup. `--without-keys` goes on when they are lost for good.

If the computer stops in the middle, delete what is left: a database `crm_restoring_<time>` and a
folder `.restoring-<time>`.

## Rehearsal

A backup that was never restored is a hope. Do this every three months and after larger updates, on
another machine or in another folder with its own `.data/`, never in the running installation:

1. Restore the newest backup as above, on another `PORT`, with `CRM_AUTOMATION=off`.
2. Compare with the running application: number of records per module, a record with its notes and
   attachments, a file of Documents, the recycle bin, a report.
3. Sign in as somebody with two-step sign-in, and use a connection. Both prove that the keys are right.
4. Write down how long it took and what was missing. Delete the copy: it holds real data.

`scripts/installation/installation.int.test.ts` runs the round trip in CI with two organizations,
writes during the backup, a damaged backup, wrong keys and a target in use.

## How it works, and why not pg_dump

The embedded PostgreSQL ships only `initdb`, `pg_ctl` and `postgres`; the tools of a server can be
missing or older than the server. So the commands read and write the tables over the normal
connection, each value in the text form that `pg_dump` uses too. The shape of the database is not
copied but built by the migrations, and compared line by line. A new table needs no change here.
Partitioned tables, materialized views and large objects are refused; the application uses none. A new
folder for files does need one: add it to `storageRoots` and `referencedFiles` in
`scripts/installation/`. A new environment variable has to be listed in `settings.ts`; a test says so.
