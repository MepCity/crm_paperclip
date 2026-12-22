# ADR 0020 — Durable storage behind the in-memory record engine

- Status: Accepted
- Depends on: ADR 0012 (tenancy, RLS, migrations). Does not decide the physical design left open
  in ADR 0002; it can be replaced by it without changing the record port.

## Context

The record engine kept every organization in process memory. A restart lost all records, notes,
tags, history, the recycle bin and attachment metadata.

## Decision

1. The in-memory engine stays the only query engine. PostgreSQL holds its state in
   `record_store_entries` (organization, kind, module, key, JSONB) and one
   `record_store_heads` row per organization with a revision. RLS, grants and the tenant context
   follow ADR 0012.
2. **Write-through.** Changes of one organization run one after another on a private copy. The
   difference is committed in one transaction, and only then published to readers and
   acknowledged. A failed commit drops the copy. Convert, merge, mass delete and import are one
   transaction each.
3. **Loading.** The first use of an organization loads it once; concurrent callers share the load.
   A failed load is retried by the next request. There is no fallback to memory.
4. **Fence.** A commit names the revision it is based on. When another process has written, the
   change is refused with a conflict and the state is reloaded. The same reload settles a commit
   whose answer was lost.
5. **First state.** The synthetic records are stored once, when an organization has no head row
   (`CRM_DEMO_RECORDS`, default: outside production). They are ordinary records afterwards.
6. **Values.** Dates, big integers, sets, maps, bytes, `undefined` and text that JSONB refuses are
   tagged. JSONB does not keep key order, so engine comparisons ignore it.
7. Approval and journey observers run after the commit. When a fail-closed observer refuses, a
   second transaction takes the change back.

## Limits

- One server process may write. A second one is fenced, not merged, and a process does not see
  another one's writes until its own next write. The worker process must not write records.
- Every organization in use is held in memory completely, and loading time grows with it.
- One writer at a time per organization. An import blocks other saves of that organization, and
  its computation occupies the process: about 5 s for 4,000 rows.
- A crash between a commit and its observer leaves the record without its approval request or
  journey step. A crash before the second transaction of a refusal leaves the refused change.
- Attachment bytes stay on local disk (20 MB per file) and need their own backup.
- Import history and undo information are still in memory.
