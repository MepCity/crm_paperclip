# ADR 0005 — Notes, attachment storage and CSV import/export

- Status: §1–§3 Accepted (§1: 2026-10-14, MEP-534; §2: 2026-10-15, MEP-594; §3: 2026-10-15, MEP-604)
- Date: 2026-10-14
- Decider: CTO
- Issue: MEP-523
- Scope: Module 6 logical boundaries; §3 authorizes bounded transfer, no physical schema approval

## Context and boundaries

Module 6 needs durable notes, file attachments and CSV transfer without a second
record-write path. ADR 0001 requires explicit organization context, tenant
isolation and metadata-driven validation. ADR 0003 governs shared UI foundations;
ADR 0004 keeps route handlers thin and the browser contract separate from domain
services. The board's lighter parity rule applies from Module 2 onward; any
unverified limit or behavior below is a proposal, not observed reference parity.

ADR 0002 (MEP-40) remains pending. This ADR proposes logical responsibilities,
relationships and lifecycle rules, not the physical record schema, indexes, RLS
implementation or database job-queue library. A dedicated logical child record
can later use either shared record storage or a dedicated table. Neither choice
is committed here. No reference CRM mutation, import, export or upload was run.

## Evidence register

Metadata references below are relative to the local research metadata root.
Only field structure was inspected; no customer values or identifiers are copied.
Public documents were checked on 2026-10-14. To comply with the repository's
naming ban, public source addresses retain their exact path but omit the
branding-bearing hostname. `Help` means the reference CRM public help origin;
`Developer` means its public developer-documentation origin. These are source
locators, not application URLs; no replacement hostname is invented.

| Key | Source | Evidence and limit of inference |
| --- | --- | --- |
| M1 | `modules/Notes/fields.json` | `Note_Title`: text, 120; `Note_Content`: textarea, 65,535; mandatory `Parent_Id`: lookup, 120, with target `se_module`; `Associated_Id__s`: bigint, 30. Owner, creator/modifier and times also exist. Metadata does not resolve the associated-ID semantics. |
| M2 | `modules/Attachments/fields.json` | Mandatory `File_Name`: text, 100; `Size`: bigint, 100; mandatory `Parent_Id`: lookup, 120. Owner, creator/modifier and times also exist. No exported MIME allowlist or storage key. |
| M3 | `modules/{Leads,Contacts,Accounts,Deals,Tasks}/related_lists.json`; `modules/Tasks/fields.json` | Notes and Attachments are related lists on these parents. Tasks has `Who_Id` and polymorphic `What_Id` targeting `se_module`; notes have one parent, not both activity relationships. |
| C1 | `packages/core/src/records/contract.ts`, `README.md` | Factory binds authorized `OrgContext`; CRUD, metadata, pagination/projection and duplicate discovery/merge already exist. No attachment streaming, import-job API, permission capability API or cross-call transaction contract exists. |
| C2 | `packages/core/src/records/fixture/hooks.ts`, `registry.ts`, `index.ts` (MEP-497) | Module bundles expose synchronous `applyRules`, `afterWrite`, `afterDelete`, `afterSeed`, `readRecord`, `orderRows` and `mergeRelatedRecords`. These are internal fixture hooks, not public service or database transaction hooks. |
| C3 | `packages/core/src/records/fixture/activity-hooks.ts`; `activity-delete-contract.test.ts` (MEP-518) | Successful parent deletion removes linked activities after all target checks. Locked/completed children also disappear. Merge deliberately does not dispatch parent delete hooks. Recycle-bin restoration is absent. |
| C5 | `research/specs/duplicates.md` | Documented merge transfers notes and attachments to the master. Current fixture merge-related deletion is not that transfer contract. |
| C4 | `packages/db/src/schema/index.ts`; ADR 0001/0003/0004 | DB currently exports auth and tenancy schemas, not a persistent CRM record adapter or durable jobs. ADR 0001 defers the worker/queue to a later phase. |
| P1 | reference CRM documents — Help: `/portal/en/kb/crm/manage-crm-data/attachments-and-notes/articles/manage-notes-and-attachments` | Record attachment selection: at most 10 files and 100 MB combined per upload, without a per-record file-count limit. Profile permissions restrict notes/attachments; deleted attachments enter a recycle bin. |
| P2 | reference CRM documents — Help: `/portal/en/kb/crm/manage-crm-data/attachments-and-notes/articles/attachment-from-desktop` | Another desktop-upload guide specifies five files and 20 MB combined. It conflicts with P1; neither establishes the active instance's rollout. |
| P3 | reference CRM documents — Help: `/portal/en/kb/crm/manage-crm-data/attachments-and-notes/articles/organizing-notes` | Note title is optional; content limit is 65,535 including rich-text HTML. Notes may contain five attachments totaling 20 MB. Note-import file limit is separately 50 MB. |
| P4 | reference CRM documents — Help: `/portal/en/kb/crm/data-administration/import-data/articles/import-data-into-a-crm-module` | Import guide: 25 MB/file, 500 columns; row limits by tier: Free 1,000, Standard 20,000, Professional 50,000, Enterprise 100,000, Ultimate 200,000. Create, update and combined modes use matching fields. |
| P5 | reference CRM documents — Help: `/portal/en/kb/crm/data-administration/import-data/articles/import-data` | Other guide: CSV 5/10/25 MB by tier and Standard/Professional/Enterprise/Ultimate row limits 10,000/20,000/30,000/50,000. The two guides disagree. |
| P6 | reference CRM documents — Developer: `/crm/developer/docs/api/v8/upload-attachment.html` | Public API accepts multipart file or link, one per call, under a parent-scoped Attachments resource; Notes is also supported. Public API documentation does not prove browser requests. |

## 1. Notes as parent-bound logical child records

### Options

| Option | Benefits | Costs / evidence |
| --- | --- | --- |
| A. Register Notes as a record-service module, with one typed parent reference | Reuses validation, audit fields, organization context and module bundles; matches M1/M3. Adapter can change under ADR 0002. | Needs parent authorization and a related-list contract; existing port alone does not enforce every parent-dependent rule. |
| B. Separate note repository/service and dedicated note table | Straightforward specialized indexes and rich-text handling. | Parallel CRUD/validation path unless it delegates to the record service; prematurely chooses physical storage if the table is approved now. |
| C. Embed a notes array in each parent record | Convenient single-parent fetch. | Independent note IDs, owners, updates, pagination and concurrent edits become difficult; weak fit for M1 and P3. |

### Recommendation (Proposed)

Choose A at the logical boundary. Notes have their own ID and fields, plus one
`{ module, id }` parent reference. Wire codecs map `Parent_Id` and `$se_module`
to that reference; `$se_module` is a proposed transport discriminator, not an
exported Notes field. Validate targets against registered, supported parent
metadata, not an arbitrary module string. Do not duplicate the activity What/Who
pair or overload `Associated_Id__s` before its meaning is researched.

Create/update/delete require the appropriate child action and access to the
parent in the same organization; reading a note requires parent visibility.
Never trust a parent lookup that only succeeds globally. A Notes owner cannot
make an inaccessible parent visible. Title is optional; enforce M1 lengths and
server-managed audit fields. Store validated rich-text content in a representation
chosen by the Notes screen spec; sanitize HTML on entry and safe rendering, and
include markup in the content-length budget (P3). Sanitizer policy remains open.

Use the MEP-497 module bundle's `applyRules` for synchronous fixture parent
validation and `afterDelete` composition for child removal. Compose with existing
activity hooks; do not replace them. Keep asynchronous file I/O outside these
hooks. A future persistent adapter must preserve the public behavior with its
own transaction and durable cleanup implementation, not depend on fixture maps.
No new transaction method is assumed on `RecordService`.

Follow MEP-518: validate the entire parent batch before any removal; on success
remove directly bound notes and their attachment metadata, including locked
children. No detach-to-null behavior: M1 makes the parent mandatory. Logical
parent/child removal must be atomic in the persistent adapter; blob deletion can
follow asynchronously after commit. Fixtures model the logical cascade only.
This permanent-removal proposal differs from the documented recycle bin and
requires explicit acceptance or a separately scoped restore design.

For merge, propose moving notes and attachments from duplicate parents to the
master without changing child IDs or deleting blobs, following C5. Keep this
separate from parent deletion. The current `mergeRelatedRecords` deletion list
is not suitable for transfer; a future module-local transfer contract is needed.

### Open questions

- Which additional parents, including Events/Calls, are confirmed by Module 6 research?
- Does `Associated_Id__s` represent a secondary relationship or an internal identifier?
- How should merge resolve transfer authorization, locked children and duplicate
  links? Existing merge skips `afterDelete`; test transfer without deletion hooks.
- What happens on conversion and reparenting? Do not infer either from deletion.
- Which formatting/sanitizer rules and child permissions apply? Current role
  placeholders cannot claim full profile parity.

## 2. Attachment metadata separate from file content

### Options

| Option | Benefits | Costs / evidence |
| --- | --- | --- |
| A. Private local disk behind a blob-store port | No paid service; works with local start (ADR 0001). Supports streaming and a later adapter change. | DB/filesystem cannot commit atomically; backup and cleanup need explicit handling. |
| B. Object storage from day one behind the same port | Durable shared storage across processes/hosts; supports deployment growth. | Adds infrastructure and credentials; hosted spend requires board approval. |
| C. Binary contents inside PostgreSQL | Single database backup and transaction boundary. | Large rows, database growth and expensive bulk transfer; mixes record queries with blob workload. |

### Recommendation (Proposed)

Choose A initially, with a small server-only blob-store abstraction supporting
streamed write/read, delete and reconciliation. B remains an alternative adapter,
without a paid dependency or object-storage deployment decision now. Never put
bytes or a filesystem path into ordinary `RecordData` or JSON responses.

Maintain an organization-scoped logical metadata entry: attachment ID, parent
module/ID, original display filename, actual byte size, detected media type,
opaque storage key, checksum, creator/modifier/times and lifecycle state. Preserve
M2 API field names at the wire boundary. Storage key and lifecycle fields are
internal proposals, not exported reference fields; their physical table awaits
ADR 0002. Parent may be a note; resolve the ultimate parent for access and cascade.

Propose separate configurable budgets: record upload selection 10 files/100 MB
combined (P1), note upload selection five files/20 MB combined (P3). A single
record file cannot exceed that record selection budget. P2 remains a conflict,
not grounds to call 20 MB a universal per-file limit. Byte units are unresolved;
propose decimal MB and test exact byte boundaries once accepted. Count bytes while
streaming, including aggregate budget across one selection; do not trust headers.
Multipart transport may send one file per call (P6); enforce aggregate selection
limits through a server-owned upload batch, not client-only counters.

Proposed initial allowlist: PDF, UTF-8 text/CSV, PNG/JPEG/GIF and DOCX/XLSX/PPTX.
Validate extension, claimed media type and actual format together, with bounded
inspection of ZIP-based office containers; reject malformed formats, macros,
executables and active HTML/SVG. This is a local security/product proposal,
not reference evidence. Broader office/archive types need a research-backed
policy before implementation. Downloads use attachment disposition, a safely
encoded filename and `nosniff`; no inline execution or public blob URLs.

At download time, authenticate and bind organization context, load scoped
metadata, then check current ultimate-parent visibility (and attachment View
permission when available). Parent viewers may download; the filename/key alone
never grants access. Upload/delete require their corresponding action, parent
access and the agreed parent lock rule. Keep future granular authorization behind
services; do not assign every member unrestricted rights or assume `get` is a
complete future permission API.

Derive keys solely from server-generated opaque tenant and attachment components.
User filenames are display data only: never concatenate them into a path. Reject
invalid key components, separators and traversal encodings; confine resolved paths
to a private configured storage root and prevent symlink escape. Disk contents
stay outside static/public directories. Object-store keys use the same tenant
namespace. Every operation and reconciliation is tenant-scoped; no cross-tenant
content deduplication is proposed.

Use a recoverable lifecycle: reserve scoped pending metadata, stream into private
staging, verify limits/type/hash and recheck parent access/existence, atomically
publish the blob, then mark metadata ready. Only ready entries are readable. On
failure, retain enough pending state to clean up; a deleted parent cannot acquire
a late ready attachment. Persistent publication/cascade needs serialization or
conditional commit in the future adapter; it is not solved by two port calls.

Delete metadata visibility and persist a cleanup intent in the same database
transaction as logical deletion. Physical removal is idempotent and retried;
missing blobs count as success. Proposed reconciliation every day: purge abandoned
pending uploads older than 24 hours, retry deletion intents, and quarantine
unreferenced blobs for 24 hours before removal. Never remove a ready referenced
blob, an active upload or a different tenant's objects. Back up metadata and
blobs as a coordinated set. Retention durations and the managed scheduler are
proposals, not an existing fixture guarantee.

### Open questions

- Does the active reference instance use P1 or P2? Confirm via read-only evidence.
- Which file types are needed, and is malware scanning required before real use?
- Accept permanent deletion aligned with MEP-518, or add recycle-bin retention?
- Which parent-lock checks apply to adding/deleting children? Child lock bypass
  during parent cascade follows MEP-518 but direct child mutations need a contract.
- Who owns backup, storage quotas and the managed reconciliation runtime?

### Decision (2026-10-15)

Accepted by the CTO for §2 (MEP-594):

- Choose option A: a server-only blob-store port, initially private local disk
  under a configured root. Attachment metadata is a parent-bound logical child
  module (`Attachments`) in the fixture record engine, like Notes. Physical
  tables await ADR 0002. Bytes and filesystem paths never enter `RecordData` or
  JSON responses.
- Support `file` (blob) and `link` (HTTP/HTTPS URL only, no blob). The server never
  fetches a linked page; its title is the URL.
- Interim configurable selection budgets use decimal MB: records allow 10 files
  and 100 MB combined (P1, OQ-01); notes allow five files and 20 MB combined (P3).
  Count streamed bytes; do not trust headers.
- Allow PDF, UTF-8 or Windows-1254 text/CSV, PNG/JPEG/GIF and DOCX/XLSX/PPTX. Validate extension,
  declared media type and actual signature together. Reject HTML, SVG,
  executables and macro-enabled files.
- Downloads require a session, organization context and ultimate-parent view
  permission. Use `Content-Disposition: attachment` with a safely encoded name
  and `X-Content-Type-Options: nosniff`. No public blob URLs.
- Deletion is permanent, without a recycle bin, as in §1; explicitly disclose
  this difference at the module gate. Cascade parent deletion to attachments;
  merge transfers attachments to the master without changing IDs (§1 C5).
- Cloud and built-in drives remain disconnected (AT-04, AT-11–AT-21); dialogs
  display only the disconnected state.

Other §2 proposals, including reconciliation schedules and retention durations,
remain unaccepted. This decision does not accept §3 or select physical tables.

## 3. CSV transfer through the record service

### Options

| Option | Benefits | Costs / evidence |
| --- | --- | --- |
| A. Synchronous request with a small hard row cap | Least infrastructure; easy with the current fixture. | Timeouts, disconnections and retries can duplicate successful rows; inadequate for documented tier limits. |
| B. Durable background job with streamed input/output | Bounded memory, progress, recovery and row-level results; handles documented volumes. | Requires persistent jobs and a worker earlier than ADR 0001 planned; cross-process fixture records cannot support it. |
| C. Browser-driven batches | Can prototype against the fixture without a worker. | Closing the tab stops execution; retry state and authorization become fragile. Not a durable completion guarantee. |

### Decision (Accepted, CTO, 2026-10-15)

Choose A for the first delivery: bounded synchronous, process-local transfer
behind `TransferService`. No durable queue, managed runner, restart recovery or
background-completion promise is provided. A persistent runner and atomic
mutation/checkpoint idempotency contract are explicitly deferred until ADR 0002
(MEP-40), under a separately reviewed follow-up. Do not run a worker over fixture
maps or describe process memory as durable storage.

**Amendment (2026-12-23), durable history.** The transfer still runs inside its
request, but its history does not depend on the process any more:

- Jobs, row results and the ids Undo deletes are in PostgreSQL (`transfer_imports`,
  `transfer_exports`, ADR 0020). An import with committed parts can continue after a
  restart. A job without a committed result or checkpoint is marked interrupted.
- Export files lie in `MEP_EXPORTS_DIR`, by default `exports` next to the attachments,
  as `<organization>/<export>.csv.gz`; a file gets that name only once it is complete.
  The budget of 256 MB and the seven days are unchanged. A download checks the
  permission and the fields again.
- The line of an export stays for 180 days. It says why its file is gone: expired after
  seven days, dropped for newer ones, missing on the server, or erased after a permanent
  deletion (ADR 0033). It then offers a new export instead of a download.
- The automation runtime removes expired jobs and files every minute, and files of
  organizations that no longer exist about every ten.

Configurable initial budgets are decimal 25 MB per input file, 500 columns and
5,000 import data rows excluding the header. Export permits 200,000 rows
of a view (as in the reference for CSV) and at most 500 selected IDs; the rows are
written in turns with other requests and the file is kept compressed on disk, the
oldest files going first once an organization's files pass 256 MB. Exact boundaries pass; one over fails with
an explicit code and no silent truncation. Input budgets and malformed CSV fail
preflight before any write; an oversized export has a failed job and no file.
These are accepted local resource limits, not inferred subscription limits.

Only comma-separated CSV is supported, using UTF-8 (optional BOM) or ISO-8859-1.
Quoted commas/newlines and doubled quotes are supported. More than ten consecutive
empty rows terminate parsing. XLSX and VCF came later (last amendment below); XLS, ZIP and
password protection are not read.

Map metadata-defined writable fields by explicit API names. Reject duplicate
field mappings, system fields and missing mandatory create mappings/defaults.
Resolve owners and lookups by ID or unambiguous name within the current
organization only; never create fields or picklist options automatically. Reuse
`RecordService.create`/`update` validation, hooks, locks and unique checks for each
row. Invalid rows do not roll back earlier successful rows. Apply explicit
defaults and blank replacements; ignore empty cells on updates when requested.

Support Add, Update and Both. Match on `id`, metadata-unique fields or the module
default: Leads/Contacts `Email`, Accounts `Account_Name`, Deals `Deal_Name`.
Missing update targets and multiple targets are row errors. The first valid
input row for a matching key wins; later duplicates are skipped with
`duplicate_in_file`. Stored-record duplicate discovery, `deduplicate` and `merge`
are never implicit import operations. Leads Email remains non-unique; ambiguous
matches fail rather than choosing one target.

Uploads are scoped to organization and initiating user for 30 minutes, with five
pending uploads per organization (oldest evicted). Consumed uploads are removed.
History and export files are kept for seven days, newest first (amended below:
they survive a restart). Persist
only safe row numbers, field names/codes and aggregate counters in job results;
public result rows contain only skipped/error outcomes, never raw cell values. The rows that
were not taken are kept apart from them (last amendment below).
Undo deletes only IDs created by that import through `RecordService`, rechecks
delete permission, skips already absent records and never reverses updates.
A completed undo cannot run twice.

Related records go with the deleted ones as in any delete, also those that were not in the file.
`previewUndo` counts them by module, each once and without the import's own records; of those the
reader may not see it only says that there are some. History that another file brought counts as
well; what the service wrote itself belongs to its record and does not. Its fingerprint stands for exactly that set.
The undo counts again inside its own write and deletes nothing unless the fingerprint still fits.
Without one it is refused as soon as another record would go too (`undo_unconfirmed`).

Import requires create permission for Add, update permission for Update and both
for Both. Undo requires delete permission; export requires read permission at
execution and download. History is available only to current organization
members. Separate profile export permission remains an explicit local difference.
The composition root supplies live action authorization and organization members;
projection is not an authorization boundary. Requested hidden fields fail with
`field_not_allowed`, including explicit exclusions. Download also rechecks field
visibility before releasing a retained file.

Export uses the requested saved view (the default All view when omitted) or
selected IDs, and paged service reads. Intersect fields with metadata visibility;
put `Record Id` first and use field labels as headers. Keep IDs as strings and
serialize CSV quoting correctly. Neutralize non-numeric formula-leading text
(`=`, `+`, `-`, `@`, tab or CR) with an apostrophe, including error reports when
provided. Filenames are `<Module>_<YYYY_MM_DD>.csv`. Concurrent writes under
offset pagination are explicitly accepted as best effort; no snapshot promise
is made. A stable snapshot/cursor remains future persistent-adapter work.

Notify Email (CSV-09, Module 10), Layout selection (CSV-11, Module 11) and Create
New Fields (CSV-20, Module 11) were disabled with `laterModule` at first; new fields are offered
now, a layout is not asked for while every module has one, and the mail still has no sender. Export criteria
construction is deferred; scope is selected through saved views. The CSV wizard
and histories were not observed in the reference session: these rules are
provisional product behavior approved by the CTO, not a claim of observed parity.

**Amendment (real-data import, 2026-10-29).** Repeated header names are accepted and
disambiguated as `<name> (2)`, `<name> (3)`. A value that does not fit an optional, non-lookup,
non-matching field no longer fails its row: the field is left empty and a `warning` row result
(`value_cleared`, field name and row number only, never the cell value) is recorded and counted
in `counts.warnings`. Required fields and lookup or owner failures still skip the row. Picklist
cells match stored values and display labels ignoring case, spacing, punctuation and diacritics.
Export writes owner and lookup fields as display names followed by a `<Field> Id` column, and uses
the requesting user's interface language for headers and the record id column. Auto Mapping
matches API names, English labels and Turkish catalogue labels. Public result rows may therefore
have the outcomes `skipped`, `error` and `warning`.

**Amendment (second real-data round, 2026-10-29).** Auto Mapping prefers a reference field's name
column over its id column. An unresolved owner becomes the importing user with an `owner_defaulted`
warning, and an unresolved optional lookup is cleared with the original warning code. Contact names
match without salutation, case, diacritics or spacing differences. State / province fields are open
text. `Created_Time` and `Modified_Time` are importable and travel through
`RecordWriteOptions.sourceTimes` (ISO 8601 UTC, validated); Created By and Modified By remain
managed. Each row is counted once in `counts`, and exports write picklists as display labels.

Export offers every visible field plus Salutation, First Name and Last Name of Leads and Contacts.
Those three are form-only in metadata (pages show Full Name); without them an export could not be
imported again, because Last Name is required and a joined name cannot be split safely.

Third CSV correction: dotted `.id` columns are excluded before header normalization, including
when no name column exists. Explicit Turkish source aliases cover composite addresses, employee
count, ticker, industry code and source timestamps in either UI language. Source timestamps
accept ISO dates with space/T separators and day-first dotted/slashed dates; zone-free values
are read in the time zone of the importing user. Deals Stage exports use stored keys to retain source stage identity
when the UI display label differs. Exact stored-value matching still wins over display labels;
Closed Lost and Closed Lost to Competition stay distinct. Owner fallback warnings use a separate
message and generic Warnings headings. Export field/module labels, dated filenames and import
page titles follow the interface language. No customer values are included in fixtures.

**Amendment (file kinds and column formats, 2026-12-24).**

- **XLSX** is read by a small reader of our own (`xlsx-read.ts`), because a library that builds the
  whole workbook cannot be stopped at a limit and holds up other requests. It unpacks the parts it
  needs piece by piece and gives way every 10 ms. Limits: 25 MB as uploaded, 250 MB unpacked (counted
  while unpacking, not as the archive claims), 50 million characters, 500 columns, 5,000 rows.
  Document type declarations are refused. Macros, links to other files, charts and hidden sheets are
  not looked at; formulas count with their stored value. Old `.xls` files and files with a password are
  refused with the advice to save as `.xlsx`. With several visible sheets the wizard asks for one.
- A cell that is a number or a date in the file is taken as such, whatever notation the person uses; a
  text in it is read like a CSV cell. Row numbers in results are those of the sheet.
- **VCF** (versions 2.1 to 4.0) fills Leads and Contacts. Without a last name the shown name or
  the company gives one, because a record needs it. Pictures are left out.
- Each mapped date or number column can have a **format**. One is suggested only where the values would be
  read wrongly in the notation of the person; 12/03/2026 alone stays in that notation.
- New fields made in the wizard have a type, guessed from the values, and stand in the first section of
  the layout. Undo leaves them.
- New records can be added without looking for existing ones (`matchField: null`), and without starting
  workflows, approvals, journeys and cadences (`triggerAutomation: false`). Processing locks, reminders,
  signals and the history still work. The second choice is our guess: the reference does not document one.
- The **rows that were not taken** are kept with their values in `transfer_imports.refused` (up to
  5 million characters) and can be downloaded as XLSX, with the reason in a last column, by whoever sees
  the import. They go after seven days with it, at once when a person is erased (all imports of the
  organization, ADR 0042) or records of the module are deleted for good. A row refused because its person was
  erased is not kept.

### Resolved and deferred questions

- Conflicting edition row limits: use the accepted local budgets above; exact
  instance tier/rollout and Notes CSV remain research follow-ups.
- Matching fields and empty semantics: resolved above. Dates/times use existing
  record-service representations; do not infer locale-specific formats.
- Runner and durable idempotency: deferred until ADR 0002; no automatic recovery.
- Snapshot: best effort accepted. Export permission: current read permission;
  separate export profiles await the permissions module.
- Retention: seven days, including undo eligibility, in durable storage (amended below).

> Note, 2026-12-23: the permissions module exists (ADR 0017); exporting is a right of a profile,
> given per module.

## Consequences and acceptance work after approval

The recommendation keeps record behavior behind the existing port while separating
blob transport and transfer orchestration. It adds lifecycle state, reconciliation
and durable job responsibilities; none exists merely because a fixture hook does.
Implementation cannot promise durable background work until a compatible persistent
adapter exists. Physical storage and RLS remain open under ADR 0002.

Future implementation acceptance must cover tenant isolation, inaccessible/deleted
parents, composed activity/note/attachment cascade, rejected parent batches,
merge/conversion distinctions, rich-text safety, malicious paths/symlinks, type and
exact-size boundaries, publication/delete races and failed cleanup. CSV checks
must cover mapping and unique-field differences, malformed files versus row
errors, partial success, changed permissions, hidden fields, quoting/formulas
and explicit export limits. Crash/retry/cancel and metadata recovery checks await
the durable adapter. Tests run for an implementation are recorded on its issue.

CTO review must resolve or explicitly defer the numbered subject areas' open
questions and identify accepted local deviations. The accepted §3 authorizes only
the bounded first delivery described above; it does not change ADR 0002 or bypass
the module board gate. Proposed §2 remains
subject to its own acceptance.

**Dependent files for product lines and subforms.** Add one optional CSV or XLSX per
list in the Upload step. Each file uses its own charset, delimiter and sheet selection.
File, column and unpacking limits are the same as for the main file. The row budget
for each dependent file is four times the main file's budget (20,000 rows by default).

Map Parent ID to a column in the dependent file and to a column in the main file.
In update-only mode, it can instead match the ID of the record found by the main
file's update key. Parent keys match exactly after trimming whitespace. Repeated
main-file parent keys stop the import before it writes. Unmatched dependent rows
are errors and other parent records can still import. The issues download gives
the dependent filename and row number, and the main-file row when applicable.

New records take their dependent rows in file order. Updates append rows without
a Line ID and edit rows whose ID belongs to that parent. Existing rows keep their
positions and unmapped values. Fixed subforms require IDs from the list's definition.
A rejected line prevents the entire parent write. A new document with a product
file must have at least one matching line. With no product file, the wizard warns
before submission and reports the number of empty documents afterward.

Product references accept visible record IDs, codes, unique field values and names.
Quantity and list price default to one and the visible product price on new lines.
The record service calculates totals from the resulting lines and applies price
book rules. New lines with no tax selection have no line tax. Separate tax names with a semicolon. A supplied rate must equal the
organization's rate. Unknown or mismatched product taxes generate warnings with
the file value. A mismatch on a document line refuses the document. Explicit line
tax selections use the current organization rates, while unmapped historical
selections keep the saved rates.

The parent's write, its lines and the import checkpoint commit together. A
resumed import continues from the last stored parent. History and undo use the
ordinary import rules. Undo removes documents created by the job, including
their lines. Updates to existing documents remain.

In Leads and Contacts, the former stored Campaigns unsubscribe value is read as
Campaigns. An imported unsubscribe mode implies email opt-out when the file
does not say otherwise.
