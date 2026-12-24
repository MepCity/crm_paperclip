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
   acknowledged. A failed commit drops the copy. Convert, merge and mass delete are one
   transaction each.
3. **Loading.** The first use of an organization loads it once; concurrent callers share the load.
   A failed load is retried by the next request. There is no fallback to memory. Decision 10 says
   how later commits of other processes come in.
4. **Fence.** A commit names the revision it is based on. When another process has written, the
   state is brought up to date and the write runs once more on it, while a lock keeps other
   processes from committing. If that fails too, the caller gets `records_changed` (409), which is not a
   duplicate-value conflict. The same reload settles a commit whose answer was lost.
5. **First state.** The synthetic records are stored once, when an organization has no head row
   (`CRM_DEMO_RECORDS`, default: outside production). They are ordinary records afterwards.
6. **Values.** Dates, big integers, sets, maps, bytes, `undefined` and text that JSONB refuses are
   tagged. JSONB does not keep key order, so engine comparisons ignore it.
7. **Observers.** What approvals, journeys and portals must hear about a commit is an `event`
   entry of the same commit, and leaves when they are done.
   - `submit` (the approval request) is a condition of the write. It runs before the write is
     visible and before the organization's next write, for all records of the commit in one
     transaction. When it fails, a second commit takes everything back except the id counters: an
     id is never given out twice.
   - Closing the requests of deleted, merged and converted records and reopening those of
     restored ones is part of `submit` too. It follows the order of the commits, so a delete that
     is delivered late cannot close a request that a restore has reopened.
   - If that second commit fails as well, the records stay stored but locked, the caller is told
     so, and submission is repeated until it succeeds.
   - `afterWrite` and `afterDelete` run once the write is visible, never refuse it, and are
     repeated up to 10 times.
   - At start, and when an organization is loaded, entries left by a crash are delivered again.
     Observers therefore derive the ids of what they store from the event id: the first action of
     a request, a journey instance, a journey step.

   - Most observers do not hear of imports with source times and quote conversions. A `complete`
     one does, and gets the content of deleted records. An observer's `origin` is stored with the
     event and handed back when the observer has to be made again.

   One transaction for records and requests was considered. The record connection (`crm_app`)
   cannot read memberships, which approver resolution needs, and journeys write records and send
   mail, so they need the stored event in any case.

8. **Links.** Many-to-many relations between records (Products with Contacts, Leads, Deals and
   Accounts) are `link` entries, one per pair, readable from both ends. They stay while a record is
   in the recycle bin and return with it, go on permanent deletion, move to the master on merge, and
   are copied to the contact, account and deal on lead conversion. A record hidden from the member
   is left out of lists and counts; changing a relation needs edit on the
   Contact, Lead, Deal or Account and view on the Product, from whichever side it is made.

9. **Definitions and views.** What an organization changed about its modules (`customization`
   entries: fields, layouts, labels, conversion mapping and their audit) and its custom views are
   entries of the same state, so a new definition and the records it was checked against are one
   commit. The same write queue is the single writer: a definition cannot change between the check
   of a record and its save. Personal view state (favourites, last used view) is a table of its own.

10. **Several processes.** A read that starts after another process has committed sees that commit.
    - **Check.** When a record service (one per request or job) is used for the first time, and at
      every `openRecordStore`, the process reads the one head row of the organization by its
      primary key. Callers that come while a check is on its way share the next one, never the one
      that has already asked. The head names its writer, so a process never loads its own commit.
    - **Only what changed.** Each commit stores the keys it touched in `record_store_commits`. A
      process that is behind loads those entries in one statement; a key without an entry was
      deleted. Collections nobody touched stay the same objects, so what is cached for them stays.
      The last 500 commits are kept. A process further behind, or a commit of more than 20,000
      entries, costs a full load.
    - **One state per piece of work.** A write unit works on its own copy and asks nothing. A
      service keeps the state it started on, so the pages of a list fit together; a commit of its
      own process still shows at once. A service that rested for 5 s or is a minute old checks
      again. An export and a scan (`openView`, `scan`) keep one state to their end.
    - **Readers never wait for the write queue.** While a write runs, a newer state is kept beside
      the one the write builds on and takes its place afterwards. Waiting could block for good: a
      write waits for its approval request, which may need a row the reader holds.
    - **Observers.** Undelivered events of another process are left to it for 60 s. If they are
      still stored then, that process is taken for dead and this one delivers them.

    `LISTEN`/`NOTIFY` was considered instead of the check. A notification arrives after the commit
    is acknowledged and is lost while the connection is down, so it cannot promise what the check
    does. As an extra it would only save a query that takes less than a millisecond.

   - What a merge does with everything that names a merged record is decided in
     `records/merged-references.ts`, for every table and every kind of entry; a test fails when a new
     one has no decision. Tags, campaign places, guests and links move in the commit of the merge;
     e-mails, feeds, signals, form submissions, cadences, journeys, portal logins and compliance data
     follow through observers. Shares and territories given by hand stay with the merged record: they
     open one record, and nobody chose to open the other. The stricter answer wins: a refusal of
     mail, a withdrawn consent or an address that was unsubscribed on one of the records holds for
     the master too. When the master was merged itself before the observers ran, they follow it to
     the record that is left. Migration 0344 moves e-mails that earlier
     merges had left behind.

## Limits

- Reads need the database: when it cannot be reached they fail instead of answering from memory.
- A commit of another process costs the next reader about 10 ms with 50,000 leads, because the
  collections it touched are copied, though their indexes go on; a conflict costs the writer that and a second run.
- Records, definitions, views and settings of the record store are safe with several processes.
  Other things are still kept per process: uploaded files waiting for their import, sign-in attempt
  limits, and the limits on functions and queries that run at the same time. Runs over stored records (scores, segments, territories) can be done twice.
- Every organization in use is held in memory completely, and loading time grows with it.
- A list or count compares every record of the module with its filters, but only as it is stored; a
  record is read as a whole (links named, calculated fields, masks) when a filter or the order needs
  that, and otherwise only for the page (`list-query.ts`). Of a filter or an order by a linked name,
  a formula of plain values or a tag only that field is worked out, and for a filter once for all
  records that hold the same; totals of related records, scores and territories need the whole
  record. An equal value of a text, e-mail, phone,
  website, number or lookup field is found by an index, which every write carries on, so the size of
  the module hardly matters there. With 100,000 contacts (24 December 2026, one laptop, the engine
  alone): first page 18 ms, one record by its e-mail address 0.2 ms, count 3 ms; a filter that needs
  the whole record about 0.2 s. The first such question after a start makes the index. A
  service keeps its last scans until the next commit, so walking the pages of a list within one
  request is one scan; separate requests scan again. The search over all modules looks at every record.
- One writer at a time per organization. An import takes its rows in parts, each a commit of its
  own that ends after a second. When another save waits it ends sooner: after as long as the import
  itself waited for its turn, but not before a quarter of a second, so that many people who save do
  not hold it up without end. A short import in a quiet organization stays one commit. The saves that waited come before the next part. Undo
  is still one commit, and other saves wait for it. Reads are answered meanwhile and show the state before:
  the work gives way to other requests every 10 ms, also while it writes its commit. Within such a
  unit the maps of the store are versions of one map (`versioned-map.ts`), so a row costs what it
  changes and not a copy of its module. Measured on PostgreSQL with 10,000 contacts in the module
  (December 2026, one laptop):

  | Rows | Mode | Before | After | Longest pause before | after |
  |---:|---|---:|---:|---:|---:|
  | 1,000 | add | 46.5 s | 0.20 s | 46.4 s | 31 ms |
  | 2,000 | add | 97.1 s | 0.37 s | 97.0 s | 28 ms |
  | 5,000 | add | not measured | 0.93 s | - | 34 ms |
  | 5,000 | update | not measured | 1.19 s | - | 28 ms |
  | 5,000 | both | not measured | 1.00 s | - | 29 ms |

  That is the engine alone. In the application, over HTTP with a production build and 46,000
  contacts in the module, 5,000 rows take about 4 s to add and 8 s to update: every stored record is
  then told to the write observers, one after the other. With a workflow, an assignment, a territory
  and a scoring rule on the module, 5,000 leads take 17 s. The longest pause there is one look
  through the whole module for duplicates when the import starts: 0.15 s with 46,000 records. The
  rules' own changes start after the answer and need about 30 ms each with 34,000 leads, because
  each is a save of its own that still copies the list of the module's records.
  Each part of an import goes on with the indexes of the module instead of making them again.
  With 100,000 contacts in the module, over HTTP, the longest wait of a save during an import (24
  December 2026, one laptop, load 6 to 16): 1,000 updated rows with 20 people 5.5 s before and
  1.0 s after, 5,000 with 50 people 12.8 s and 1.6 s. In exchange the import itself takes longer
  while others save: 5,000 rows 31 s instead of 25 s.
  The kind of file makes no difference to that: over HTTP with a production build (24 December
  2026, a machine that was busy with other work) 5,000 leads with eight columns took 5.3 and
  5.8 s from XLSX and 4.8 and 5.8 s from CSV. Reading the file took 0.2 s for XLSX and 0.1 s for
  CSV. The longest answer to another request was 121 ms for XLSX and 144 ms for CSV, against 8 ms in
  the middle.
- An import whose commit lost its answer is not called failed: it counts as running until its lease
  ends, and then the mark stored with the records decides.
- The application's bundles hold the engine more than once and share one store. What the store
  hands out is therefore recognized by a registered symbol, never by the class of one bundle.
- A list, count, sum or search gives way to other requests and keeps the state it began on. Those
  that have to work something out of more than 500 records take turns (`heavy-reads.ts`): two at
  once in a process; of the others each organization has its turn, within one in the order they came. Before, such reads ran one after another
  without a pause; every transaction needs several turns of the one thread, so transactions held
  their connections for seconds and other requests found none within 5 s and ended with a 500.
  Who waits for a turn holds no connection. After 15 s a person's request is answered with 503 `busy`
  and `Retry-After`; so is one that still finds no connection. The browser asks once more after 10 to 15 s before it
  shows that. Work of the system waits on.
  Over HTTP with a production build, 100,000 contacts and 50 people who ask again at once (24
  December 2026, one busy laptop, load 9 to 20), a filter by the name of the account: before, 59
  of 100 requests failed and the others took 12.8 s in the middle; after, none of 600 failed and
  they took 1.7 s. One person alone: 0.6 s before, 0.05 s after. A list by the name of the account
  still puts all records in order, but asks the name and visibility of each account once: with
  20,000 accounts 0.06 s of work each instead of 0.15 s; 50 people wait 3 s in the middle and 5 s at
  most, before 5 s and 9 s. The order of the names is not kept between requests. It is not the same
  for everybody: a linked record that a person may not see stands under the name for hidden ones,
  and each person chooses by which part of a name people are sorted. An order made for one person
  would show another where a hidden name belongs, and one that is made for everybody and corrected
  for each reader still asks for the visibility of each account. There is little to gain either:
  of the 0.1 s that one person waits, comparing names takes about 2 ms (25 December 2026); reading
  what this person may see takes the rest, and that must be done each time.
- Charts, reports and totals read a few fields of all records. Only those fields are worked out,
  unless one of them needs the whole record (roll-ups, scores). The 13 components of the home page
  with 30,000 deals and 20,000 leads took 2.1 s before and 0.4 s after.
- A merge looks up who names the merged records and writes only those, not every record of the
  organization. Over HTTP with a production build and 100,000 contacts (24 December 2026, one
  laptop, load 4 to 10): 7.3 s before, during which nobody else was answered; 0.09 s after, others
  wait 40 ms at most. The first merge after a start makes the indexes: 0.6 s, others wait 0.14 s.
- Undoing an import deletes record by record, so that history, observers and recycle bin see single
  deletes. Each finds what goes along through the index of the links. With 100,000 contacts (as
  above) 4,000 created contacts took 126 s before and 8 s after; others wait 0.2 s at most. The
  right to delete is checked again after each time the undo gave way.
- The right to import is checked again after each time an import gave way, not for every row.
- Mass update, delete and change of owner are single writes and do not give way: about 30 ms for
  500 of 10,000 contacts.
- Every observed write costs a second commit, and other writes of the organization wait while its
  approval request is stored.
- An approval decision and the field updates it causes are still two transactions.
- Attachment bytes stay on local disk (20 MB per file) and need their own backup.
- The history of imports and exports, their row results, the rows an import did not take and what Undo deletes are in `transfer_imports`
  and `transfer_exports` for 7 days; the lines of the exports stay for 180 days after their files are
  gone. A job is stored as running before it starts and renews its
  `busy_until`; when that runs out it is shown as interrupted. An import stores its result just before
  its records and a mark (`unit_mark`) in the same commit as the records, so after a crash the mark
  tells whether they were stored. Each part has a mark of its own, and with it, in the same
  database transaction, how far the import is (`progress`) and what it still needs (`source`). An
  import whose process died goes on from there when somebody opens the history, or when the store
  is cleaned: in the background, by one process (`attempt`), at most three times. After that, or
  when its rows were erased with a person, it ends as failed with what it has, and can be undone.
- The rules of a part start before the next part is stored, so a rule can see a file half
  imported. Rows still find the records of earlier rows of their file.
- Files uploaded for an import that was not started yet (30 minutes) are still in memory: after a
  restart, or on another process, the wizard asks for the file again.
