# Updating an installation

`pnpm dev` applies migrations by itself. A built application (`next build`, `next start`) and the
worker do not: run the command yourself, in this order.

1. **Back up** ([backup-and-restore.md](backup-and-restore.md)): `pnpm installation:backup`.
2. Install the new version (`pnpm install`) and build it (`pnpm --filter @crm/web build`).
3. **Migrate:** `pnpm db:migrate` from the new version.
4. **Start** (or restart) the web application and the worker: `pnpm --filter @crm/web start`.

The old version keeps working on the migrated database, so several instances can be replaced one
after the other.

## `pnpm db:migrate`

- Connects with `DATABASE_MIGRATION_URL` (environment or `.env.local`): the `crm_owner` role,
  which owns the database and its tables. The application's own roles and superusers are refused.
- Forward only, one transaction per file. It stops at the first file that fails, names it and ends
  with exit code 1; the files before it stay applied. Fix the cause and run it again.
- May run twice at the same time, for example from two instances: the second waits and finds
  nothing left to do.

## When the order was not kept

The web application and the worker compare the migrations of their own version with the
`crm_migrations` table. While some are missing:

- every page and request answers `503` (a maintenance page in Turkish and English);
- `/api/health` answers `503` with `{"status":"unavailable","reason":"database_update_required"}`,
  or `database_unavailable` when the database cannot be asked;
- no background work starts: waiting workflow runs, schedules, signals and mail stay waiting.

They look again every few seconds and carry on by themselves; no restart is needed. The log names
the first missing migration. A database that is newer than the application is accepted.

## Jobs that wait

A job that fails because the database is unreachable or lacks a table or column uses up none of its
attempts: it is tried again after 30 seconds, then after twice as long each time, up to once an
hour. A job of a kind that this instance does not know yet (a newer one queued it) is put back the
same way, up to every five minutes. The application log names each one
(`job_deferred <kind> <id> ...` with the database's error code), and the `jobs` table keeps
`last_error_code` (`database_unavailable` or `handler_missing`):

```sql
SELECT kind, id, last_error_code, last_error_at, run_at FROM jobs
WHERE status = 'queued' AND last_error_code IN ('database_unavailable', 'handler_missing');
```
