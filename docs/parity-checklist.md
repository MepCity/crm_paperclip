# Parity checklist

One section per module. Each row is a capability of the reference CRM that
the module's research found, assigned to the module that delivers it.

### Task Subject suggestions and shared form calendars (MEP-981)

| Inventory | Evidence and interim implementation | Open question |
| --- | --- | --- |
| TF-07 | Tasks metadata confirms Email, Call, Meeting, Send Letter, Product Demo in that order. Board finding (2026-10-21) confirms opening on focus/click. Filtering, keyboard selection, editable custom text and an input-width panel follow the issue acceptance contract. Ordinary dropdown row tokens are reused. | The popup was not opened in the existing captures; exact row spacing, filtering and empty-result rendering remain unobserved. This is an interim rule, not a measured popup parity claim. |
| TF-08 | Board finding confirms click-to-open calendar and day selection. Reuse the shared calendar body; preserve DD.MM.YYYY text, YYYY-MM-DD model, partial text and impossible-day validation. No painted calendar icon, as observed. | Calendar interior geometry and navigation are not observed; shared calendar styling is interim. |
| MF date/time and Title | Board scope extension (2026-10-21): From/To use the shared calendar and retain the existing time entry and all-day conversion. Title stays free text. | Time-picker behaviour and Title suggestions remain unobserved. |
| CF-16 and Call Start Time | Board scope extension: date/time fields use the shared calendar, preserving the time. Call Subject stays free text. | Call Subject suggestions and a separate time picker remain unobserved. |
| All module date/datetime fields | Board scope extension explicitly requires the shared calendar for every form date and datetime, including Campaigns Start/End Date, Contacts Date of Birth and Deals Closing Date. No module opt-in is required. | Calendar interior geometry remains interim; this is board-directed behaviour, not a claim of observed cross-module equivalence. |


## How to read this file

- **The specs win.** `research/specs/` describes behaviour, look and request
  shapes. This file only indexes them and assigns a module. If a row and a
  spec disagree, the spec is right and the row is fixed.
- **Done** means: QA checked the capability against the cited spec section
  and found the same behaviour, the same look (the spec's Visual layout
  section) and resembling requests (`research/specs/request-shapes.md`,
  `docs/adr/0004-request-shape.md`).
- **Everything visible is listed.** The end goal is the whole reference
  system, so a capability we do not use today still gets a row and a module.
- **Later rows are not drawn early — Leads screens only.** On the screens
  built in Module 1, a control whose function belongs to a later module is
  left out until that module ships. Every such row is reported as a known
  gap at the module gate. These screens are brought in line with the next
  rule in the end-of-project batch, not before.
- **From Module 2 on, later-module controls are drawn but do nothing**
  (board decision of 2026-10-11). A control that is visible on the
  reference screen and whose function belongs to a later module (the
  `Module` column of the screen's control inventory) is drawn in its
  reference place and look, and nothing happens when it is clicked: no
  action, no navigation, no menu, no message and no tooltip. It is built
  with the shared `laterModule` state of the UI primitives. Leaving such a
  control out is a defect; its missing function is not, and is reported as
  a known gap at the module gate.
- **Amended 2026-12-23 (task P28):** a control that looks usable must do
  something. Where the function is small and the data exists it is built
  (Call logs a call, Organize and Add Related List arrange related lists per
  user, Create New Fields on import, footer Help and Accessibility). Every
  remaining `laterModule` control now says why it is unavailable: a hover
  tooltip (`title`) and `aria-description` with "Not available in this CRM
  yet." or a more precise reason, and a not-allowed pointer. It still does
  nothing when clicked.
- **Open research** marks a behaviour the specs record as unobserved. Under
  the read-only rule it can only come from the reference CRM's public
  documentation. A row with open research is built to the spec as far as the
  spec goes; the rest is reported at the gate.
- **Module assignment** follows the order in `AGENTS.md`. The assignments
  were made by the CTO on 2026-10-05 from the capability table in
  `research/specs/leads.md`; the board may move any row.
- **From Module 2 on** (board decisions of 2026-10-09 and 2026-10-11):
  behaviour stays one-to-one; the look is "same by eye", built from the
  Module 1 components and tokens; requests need not resemble the reference.
  Every screen spec carries a numbered inventory of every visible control,
  and **Done** means QA ticked that inventory beside the reference
  screenshot and found the same behaviour. A missing or misplaced control
  is a defect.

| Key | Module |
| --- | --- |
| M1 | Leads with the minimal app shell |
| M2 | Contacts |
| M3 | Accounts |
| M4 | Deals and pipeline |
| M5 | Activities (tasks, meetings, calls) |
| M6 | Notes, attachments, CSV import and export |
| M7 | Campaigns |
| M8 | Cases and solutions |
| M9 | Documents |
| M10 | Email inbox and calendar |
| M11 | Customization (fields, layouts, views) |
| M12 | Automation (workflows, assignment rules) |
| M13 | Reports and analytics |
| M14 | Home dashboard and work queue |
| M15 | Visits and social |
| P2 | Phase 2 (products, price books, quotes, orders, invoices, vendors, services, appointments, projects, forecasts) |
| P3 | Phase 3 (cadences, approval queue and every remaining area) |
| — | Not in the module order yet; see "Rows without a module" |

## Module 1 — Leads

Specs: `app-shell.md`, `list-views.md`, `record-detail.md`,
`leads-fields-and-layout.md`, `leads.md`, `leads-write-behaviour.md` (write
flows, from the public documentation), with `request-shapes.md` and
`typography.md` for every screen.

### Delivered in Module 1

| # | Capability | Spec section | Open research |
| --- | --- | --- | --- |
| 1 | Shell frame: rail, top bar, content area; navigation to Home and Leads with the active rail row; expanded Sales group | `app-shell.md` › Layout, Visual layout, Actions | Collapsed rail and group collapse were not observed. |
| 2 | Home route as a page skeleton | `app-shell.md` › Layout | Its components are M14. |
| 3 | Top-bar `+` › `Create Records` menu with the Lead entry | `app-shell.md` › Actions; `record-detail.md` › Create and edit forms | Other entries arrive with their modules. |
| 4 | Leads list page: header, view selector, toolbar, table with wrapping, footer with range, total and pagination | `list-views.md` › Layout, Visual layout, Fields | — |
| 5 | Default view, stock views and the empty state, including the two converted-lead views as empty views | `list-views.md` › Filters / views / sorting / search, View definitions from the metadata export | — |
| 6 | The three user-created views, read as stored (criteria, columns) | `list-views.md` › View definitions from the metadata export | — |
| 7 | View criteria and sort applied as defined | `list-views.md` › Criteria wire format, Saved and response sort evidence | — |
| 8 | Filter panel with field filters: operator and value per field, Apply Filter, Clear | `list-views.md` › Filters / views / sorting / search, Filter operators by field type | The result and the request of Apply Filter, how several fields combine, validation, the value controls of non-default operators, and the operators of field types other than the eight observed. |
| 9 | Sort dialog with its field list; column header Asc and Desc; Records Per Page; Wrap Text; Refresh | `list-views.md` › Actions, Filters / views / sorting / search | The result of a sort choice, the header menu on columns other than Lead Name, and whether a sorted column is marked. |
| 10 | Search inside Leads: the letter list beside Lead Name | `list-views.md` › Filters / views / sorting / search; `leads-write-behaviour.md` › B1 | The field a letter applies to and the result state. A text search inside the module was not observed. |
| 11 | Row selection with Mass Transfer, Mass Delete and Mass Update | `list-views.md` › Actions; `leads.md` › Actions; `leads-write-behaviour.md` › A3–A6 | Look and copy of the selection bar and the dialogs; result messages. |
| 12 | Record header: identity, portrait placeholder, Edit, More Options, previous and next record | `record-detail.md` › Record page, Visual layout | Previous/next order and boundaries. |
| 13 | Related-list rail frame and its show/hide control, stored as a user preference | `record-detail.md` › Record page | Entries arrive with their modules (see below). |
| 14 | Lead Status ribbon with the stage menu and the terminal menu | `record-detail.md` › Record page; `leads-write-behaviour.md` › A9 (one click saves) | — |
| 15 | Business card (five fields) and the detail sections, blank values, Created By and Modified By rows, Hide Details | `record-detail.md` › Record page, Fields | Collapse behaviour of Hide Details. |
| 16 | Inline field edit on the detail page | `record-detail.md` › Actions; `leads-write-behaviour.md` › A8 | Result of Save and Cancel, where errors appear, editors of field types other than the observed picklist. |
| 17 | Timeline › History with its filter | `record-detail.md` › Timeline, Filters / views / sorting / search | Result of applying a filter; other event types. Field-change rows: leads detail e2e "Timeline History shows a row after an inline edit" (MEP-1027). |
| 18 | Lead image shown with our own placeholder | `record-detail.md` › Record page | Upload is M6. |
| 19 | Lead owner display and the `Select User` picker | `record-detail.md` › Create and edit forms | — |
| 20 | Create Lead form: Standard layout, required markers, picklists, Country and State lists | `record-detail.md` › Create and edit forms; `leads-fields-and-layout.md` › Standard layout | Whether a compact quick-create form exists. Country and State offer the same lists as the Contacts address fields. |
| 21 | Edit Lead form | `record-detail.md` › Create and edit forms | — |
| 22 | Save validation (required and format messages, focus) and the unsaved-changes dialog on Cancel | `record-detail.md` › Create and edit forms, Flows; `leads-write-behaviour.md` › A10 | Look of server errors on the form. |
| 23 | Save and Save and New results | `record-detail.md` › Flows; `leads-write-behaviour.md` › A7 | Destination and message after a successful save. |
| 24 | Delete Lead | `leads.md` › Actions; `leads-write-behaviour.md` › A1 | The confirmation names the record and the related records deleted with it and counts them, then the page returns to the list, as measured. An account takes its contacts, deals, quotes, orders, invoices and cases along (ADR 0007, "Related records"). The count is ours. |
| 25 | Clone Lead | `leads.md` › Actions; `leads-write-behaviour.md` › A2 | Look of the clone form, the fields it leaves out and where the page goes after Save. |
| 26 | Lead schema: fields, types, required fields, limits, picklists | `leads-fields-and-layout.md` › Fields, Picklists | Country and State offer the same lists as the Contacts address fields. |
| 27 | Field permissions of the two profiles applied to list, detail and forms | `leads-fields-and-layout.md` › Field permissions by profile | Whether the shell differs by profile. Not delivered yet: one profile exists until profile-based field permissions arrive with the database adapter (ADR 0002). |

### Leads capabilities delivered by later modules

| Capability | Module | Spec section |
| --- | --- | --- |
| Convert Lead to Contact and Account with an optional Deal; Mass Convert; converted-record fields and navigation | M4 (needs M2, M3) | `leads.md` › Flows; `leads-fields-and-layout.md` › Lead conversion field mapping |
| Open Activities, Closed Activities and Invited Meetings cards; Timeline › Interactions | M5 | `record-detail.md` › Related-list structure and use, Timeline |
| Notes card; Attachments card and image upload; Add Tags and Manage Tags | M6 | `record-detail.md` › Related-list structure and use; `leads.md` › Actions |
| Import Leads, Import Notes, Export Leads | M6 | `list-views.md` › Actions |
| Campaigns card and Add to Campaigns | M7 | `record-detail.md` › Related-list structure and use |
| Emails card, Send Email, Drafts (Mass Email and unsubscribe links: done, ADR 0051; Mail Merge: done, ADR 0052); calendar shortcut in the top bar | M10 | `leads.md` › Actions; `app-shell.md` › Actions |
| View authoring and sharing (Edit, Pin, Clone, Close and Delete View sit in the menu on the open view's tab; favourites in Manage Custom View), Manage Columns, Reset Column Size, view types other than the table | M11 | `list-views.md` › Actions |
| Column header menu entries Pin Column, Hide Column and Filter by | M11 | `list-views.md` › Filters / views / sorting / search |
| Customize Business Card, Organize Lead Details, Add Related List, custom record page, layout and validation rules, dependent picklist authoring, layout editor and field permission administration; Settings entry | M11 | `leads.md` › Actions; `leads-fields-and-layout.md` › Layout |
| Assignment Rules; Run Macro works for leads, contacts, deals and custom modules (ADR 0055) | M12 | `leads.md` › Actions |
| Filter panel: system defined filters and filters by related module | Done, also as conditions of a custom view (related modules only). Open: rows of connected records, and e-mail statuses that need tracking (opened, clicked, bounced) | `list-views.md` › Filters / views / sorting / search |
| Filter panel: email operators for blocked addresses | M10 | `list-views.md` › Filter operators by field type |
| Home components (onboarding and setup steps) | M14 | `app-shell.md` › Home components currently shown |
| Social card; ad-platform lead sync entries | M15 | `record-detail.md` › Related-list structure and use; `list-views.md` › Actions |
| Cadences card and Enroll to Cadence; Review History; Voice of the Customer card; Add Kiosk and Create Client Script; applications menu, extensions entry and team-space controls | P3 | `record-detail.md` › Related-list structure and use; `leads.md` › Actions; `app-shell.md` › Actions |
| Deleting a Lead also deletes its notes and activities; a change of owner can carry the Lead's open activities | M5, M6 | `leads-write-behaviour.md` › A1, A5 |
| Mandatory-fields form opened by a layout rule during inline edit; duplicate alert on unique fields with its link to the existing record (no unique field is configured today) | M11 | `leads-write-behaviour.md` › A8, A10 |
| Overwrite and Append choice when a multi-select field is mass updated (Leads has no such field) | with the first module that has one | `leads-write-behaviour.md` › A4 |
| Links from the Lead page to records of other modules | with each module | `leads.md` › Module 1 capability and dependency table |

### Rows without a module

The module order does not name these. The board approved the assignments
below on 2026-10-11 (Module 1 gate). The three rows marked Unresolved stay
open; the board is asked again when the related module starts. The two rows
assigned to M2 moved to "Module 2 — Contacts".

| Capability | Decision | Spec section |
| --- | --- | --- |
| Sharing one record: built, see [ADR 0054](adr/0054-record-sharing.md); sharing rules: [ADR 0017](adr/0017-profiles-roles-sharing.md) | done | `leads.md` › Module 1 capability and dependency table |
| Print Preview and Print View | M6 | `leads.md` › Actions |
| Notifications in the top bar | M12 | `app-shell.md` › Actions |
| User menu in the top bar | M1 for sign-out through our own account screens; the reference menu's options are unobserved | `app-shell.md` › Actions |
| Connected Records card | Done: "Add New" connects a record to records of any of 13 modules; it is shown on both and also lists members of connected workflows. The columns are our choice | `record-detail.md` › Related-list structure and use |
| Recycle Bin: deleted records are kept 60 days, can be restored, and are removed for good only by an administrator | M6, with the other data administration tools; keeping deleted records is decided in ADR 0002 | `leads-write-behaviour.md` › A1 |
| Mass Update, Mass Transfer and Mass Delete tool pages with a criteria step (list Actions menu) | M11, with view criteria editing | `leads-write-behaviour.md` › A4–A6 |
| Filter panel: owner operators by role and by group; date operators by fiscal year and fiscal quarter | Fiscal operators done, from Company Details › Fiscal Year. Role and group operators unresolved | `list-views.md` › Filter operators by field type |
| Mass actions on every record of a view; progress indicator of a running mass action | Unresolved: availability depends on the edition | `leads-write-behaviour.md` › A3 |

### Module 1 gate

1. QA walks rows 1–27 against the cited sections and records pass or fail
   per row.
2. Rows whose open research is still unresolved are reported with what was
   built and what is missing.
3. Every row of the two tables above is reported as a known gap with its
   module.
4. The board accepted the gate on 2026-10-11. Known visual differences of
   Module 1 are fixed in one batch at the end of the project, not now.

## Module 2 — Contacts

Specs: `contacts.md`, `contacts-record-detail.md`, `contacts-form.md`,
`global-search.md`, `duplicates.md`. Closing QA in MEP-355 walked the seven
implementation areas below against the cited spec inventories and the
reference captures.

### Assigned to Module 2 at the Module 1 gate

| Capability | Spec section |
| --- | --- |
| Global search across modules | `app-shell.md` › Actions; `global-search.md` |
| Find and Merge Duplicates; Deduplicate, for Leads and Contacts | `leads.md` › Actions; `duplicates.md` |

### Global search layer — done; QA MEP-355 (MEP-349)

| Inventory | Implementation | Verification |
| --- | --- | --- |
| SH-27 | Search records is first in the top bar right controls on every shell screen | Shell and global-search component tests; global-search e2e |
| S-10, S-10.1–S-10.7, S-13 | Module selector and module search; registry supplies shipped modules; Leads, Contacts, Accounts and Deals are selectable (MEP-415); Tasks/Meetings M5 remain inert | Selector filtering, future-module no-op and module-scoped request tests |
| S-11, S-14 | Empty focused query; three-character minimum; 300 ms debounce; hash prefix selects nameOrTags and shows Record Name badge | Component request tests |
| S-12.1–S-12.15 | Record history per organization/user; newest first, unique module/id, capped at 15; absent when empty | History storage and record navigation tests |
| S-15–S-18 | Module groups, first five records, detail navigation; email M10 and call M5 inert; advanced route preserves query/module; Deals layer rows use the Deals screen header and open Deal detail (MEP-415) | Component tests; global-search e2e; MEP-355 re-walk (short query and `Deal` layer group) |

Interim rules: localStorage history, substring module filtering, debounce and group cap,
shared no-records copy and error Alert; Escape/outside dismissal and focus restoration.
Assistant and cross-application links use neutral labels and remain inert (P3).
Unavailable storage does not prevent record navigation. No tokens are changed.

### Contacts create / edit / clone form — done; QA MEP-355 (MEP-321); fixes MEP-390

| Inventory | Implementation | Verification |
| --- | --- | --- |
| F-01–F-04, F-57 | Shared form strip; Edit Page Layout and Client Script tab (opens the settings of the module) | Contacts form e2e; inventory chrome component tests via screen |
| F-05 | Contact Image (M6, inert): silhouette inside the control; title and portrait stay separate | `record-form-screen-contacts-layout.test.tsx`; contacts form e2e |
| F-06–F-32, F-17.1–F-17.8 | Metadata Standard layout; owner picker, salutation prefix, lookups, date, Twitter `@`, picklists | Module definition and shared form tests; contacts form e2e |
| F-33–F-34.8 | Mailing and Other address groups; Copy Address; Clear All per group | Dual-address rendering; contacts form e2e |
| F-54 | Description Information textarea | Shared form section |
| F-55–F-56 | Form footer view controls (the custom page opens a new form design; Standard View lists the views of the form) | Inventory footer on Contacts form |

Connected To is omitted on create (metadata-enabled but not shown in reference captures). Validation, save destinations, Save and New, unsaved cancel and clone follow interim Leads rules. Account Name (M3) lookup uses the Choose Account record picker (MEP-343, interim rule shared with Accounts); Vendor Name (P2) lookup remains inert; Reporting To uses the Contacts record picker.

### Contacts list — done; QA MEP-355 (MEP-319)

| Inventory | Implementation | Verification |
| --- | --- | --- |
| SH-14 | Registered beneath Leads; list, create and detail routes resolve the Contacts definition | Registry, shell and route tests |
| L-01–L-14, L-02.1–L-02.14 | Service views; shared sort/presentation/refresh; create split button and ordered Actions menu | Component tests; Contacts e2e passed on merged service |
| L-15–L-32 | Metadata-driven filter panel, with later-module checkbox assignments; Account Name filter active (MEP-343) | Shared panel tests; field-filter e2e passed |
| L-33–L-40, L-42–L-53; L-04.1–L-04.4; L-36.1–L-36.18 | Shared table, alphabet, row selection, pagination and detail link; row controls, Account Name link to Account detail (L-43, MEP-343) and email later-module handling | Shared table tests; Contacts and unchanged Leads e2e passed |
| L-41 | M5: rendered when activity data arrives; no badge is drawn now. Contact Name aligns with rows without activity. | CTO decision; activity-summary contract deferred to M5 |

Later-module controls: create arrow M6; view customization M11;
View Settings M11; email M10, notes M6, row pulse P3. Actions preserve the
reference order; Manage Tags/Export M6, Mass Email M10 (done for leads, contacts, cases and custom modules, ADR 0051), campaigns M7,
client script M11 and the unresolved Sheet view P3 remain inert.

Interim shared Leads rules: selection toolbar, page-size implementation,
unobserved create-menu items, filter operators, empty state and additional
header options.
Show custom views as Dropdown and row ellipsis have no handler, following the
existing shared screen boundary or the explicit delivery scope. Account cells
use the merged lookup display: names are shown and link to the active Account
record detail route (L-43, MEP-343).
Mass menu actions never create selection; dialogs act only on selected rows.
Without a selection they ask the user to select records first. Drafts opens the drafts page and
Print View opens its submenu. Unknown saved-view
columns have a read-only text rendering fallback; service-provided column lists
remain authoritative.

### Contacts record detail — done; QA MEP-355 (MEP-320); fixes MEP-388

| Inventory | Implementation | Verification |
| --- | --- | --- |
| D-01–D-09, D-32–D-35 | Shared record header and tab row; Account subtitle links to Account detail (D-03, MEP-343); Contacts add-tags row; Send Email opens the compose window; prev/next from list context | `e2e/contacts-detail.spec.ts` |
| D-07.1–D-07.15 | Contacts More Options menu; Clone and Delete handlers | Contacts detail e2e; shared menu tests |
| D-36–D-51 | Business card and Contact Information with phone call icons (D-37, D-41); balanced two-column Contact Information layout (MEP-388); active Account Name link (D-39) and inline edit via Choose Account picker (MEP-343); Timeline History filter; upcoming actions (M12, inert) | Contacts module tests; contacts detail e2e. Timeline panel and filter walked in MEP-355; **history rows: e2e "Timeline History shows a row after an inline edit" checks the v9 stream after saving and after reload (MEP-1027)** |
| D-10–D-31, D-52–D-95 (rail/cards) | Contacts related-list definitions; Open and Closed Activities cards without count badges until M5 activity data (D-30, D-31); M2 Reporting Contacts data card; Deals rail row active (D-14, MEP-415) | Related-list component tests; contacts detail e2e. **Reporting Contacts manager filter (MEP-380): covered by e2e "Reporting Contacts filters by manager id, not by a shared Full Name"** (not walked in MEP-355; card not reopened after the fix landed) |
| D-89–D-91 | Reporting Contacts rail plus, New/Add → create with Reporting To prefill; Hierarchy View opens Contact Hierarchy modal (D-90, MEP-421) | Contacts detail e2e |
| D-14, D-56 | Deals card lists the Deals whose Contact Name is this record (interim columns: All Deals view); New Deal opens the Deal create form with Contact Name, and Account Name when the contact has an account (MEP-415) | `e2e/contacts-detail.spec.ts`; `contacts-related-lists.test.tsx`, `related-deals-card-body.test.tsx` |
| AD-163–AD-164 | Contact Hierarchy modal Close Modal button (AD-163) and indented contact links (AD-164, MEP-421) | `contact-hierarchy-modal.test.tsx`, `e2e/contacts-detail.spec.ts` |

Share (M11) and Print Preview (M6) are later-module controls in More Options (Module
1 gate assignment). Find and Merge Duplicates opens the shared merge flow (MEP-352).
Connected Records is live (see above). Lower Contact Information field order
follows layout metadata (interim rule).

### Find and Merge Duplicates (record detail) — done; QA MEP-355 (MEP-352)

| Inventory | Implementation | Verification |
| --- | --- | --- |
| X-27 – X-37.5 | Criteria, matching table, selection (2–3), Search / Next / Clear | `merge-criteria.test.ts`, `merge-field-selection.test.ts`, `merge-matching-table.test.tsx`, `e2e/merge-duplicates.spec.ts` |
| X-38 – X-44.13.3 | Comparison header, conflicts-only, per-field and column selection, merge confirm | `merge-field-selection.test.ts`; `merge-comparison.test.tsx`; `e2e/merge-duplicates.spec.ts` |
| D-07.5 / Leads More Options | Menu handler → `/merge` route | Contacts/Leads more-options tests; e2e |
| SH-49 (documentary shell) | Not drawn on merge screens | N/A (out of scope per task) |

### Deduplicate (list Actions) — done; QA MEP-355 (MEP-354); fixes MEP-395

| Inventory | Implementation | Verification |
| --- | --- | --- |
| L-14.8 / X-15.10 | Deduplicate Contacts (row 8) and Deduplicate Leads (row 10) start the job without a row selection | `e2e/deduplicate.spec.ts`; Leads menu rows in `leads/list-config.ts` |
| X-45.1 – X-45.4, X-46, X-47 | Select Field panel: unique fields first, then the documented order, then the module's other text, email and phone fields; Email preselected; a fourth field is refused | `dedup-config.test.ts`, `dedup-job.test.tsx` |
| X-48 – X-50 | Deduplicate confirmation with the Auto-Merge and Resolve Conflicts notes and Learn More | `dedup-job.test.tsx`; e2e |
| X-51 | Running notice with OK; the result waits for it | `dedup-job.test.tsx`; e2e |
| X-52 – X-54 | Conflict popup: merged groups and removed records, Do it later, Resolve Now | `dedup-job.test.tsx`; e2e (Resolve Now walked in MEP-355; **Do it later: e2e "Contacts: Do it later closes the notice and keeps the list"**) |
| X-55 – X-60 | Conflict groups page: field tabs, range with arrows, match value and Duplicates columns, View; groups over three ask for three records first; the shared comparison merges | `dedup-conflict-screen.test.tsx`; e2e |

Later-module controls: none on these screens; the Leads menu rows of later modules
(M6, M7, M10, M11, M12, P3) are drawn inert with `laterModule`.

Interim rules: the automatic master is chosen by the service and is not selectable
in the automatic path, while conflict resolution offers the master radio (MEP-352
comparison); "Do it later" only closes the popup and the groups are found again from
the same fields, because no emailed link or three-day token exists (M10); the merged
and removed counts in the popup are our own wording, as the reference documents no
result copy; the list refreshes through the existing query invalidation. A rejected
module metadata load on the conflict-groups route and a failed conflict-groups query
each show a danger alert with Try again instead of returning to the list (MEP-395).
A failed deduplicate job returns to the field panel with a danger toast (MEP-354).

### Advanced search results page — done; QA MEP-355 (MEP-351)

| Inventory | Implementation | Verification |
| --- | --- | --- |
| S-19, S-20, S-21, S-22 | Top bar with search input, close icon, filter toggle button, and Sort By selector (defaulting to Modified Time desc) | Component tests; `e2e/advanced-search.spec.ts` |
| S-23.<Module>, S-24.<Module>.1–.4, S-25.<Module>.* | Result cards for Leads, Contacts, Accounts, and Notes (M6); module count badges, pagination arrows, Manage columns icon button (Icons.columns), record link (Accounts with M3 inert link), and column headers | Component tests; `e2e/advanced-search.spec.ts` |
| S-26, S-27.*, S-28, S-29 | Manage Columns dialog with column search, 10-column selection limit, Cancel, and Save | Component tests; `e2e/advanced-search.spec.ts` |
| S-30, S-31.1–.8, S-32.1–.5, S-33, S-34, S-35.1–.2, S-36, S-37 | Filter panel: module checkboxes (Contacts, Accounts, Leads and Deals active — MEP-415; Tasks M5, Meetings M5, Calls M5, Products P2 inert), system field filters with operator and user picker, Apply Filter, and Clear | Component tests; `e2e/advanced-search.spec.ts` |
| S-38, S-39, S-40, S-41, S-42, S-43.* | Row actions button, phone call icon (M5 inert), email link (M10 inert), related record links, stage badge (display chip, handler-less since MEP-415), column values with list cell formatting and user display names | Component tests |
| S-46 | Bottom link "Search across applications" (P3 inert) | Component tests; `e2e/advanced-search.spec.ts` |

Notes card (M6) is rendered with count 0, pagination controls (M6 inert), Manage columns button (M6 inert), and empty table body. S-47 is unobserved in reference captures; short query (< 3 chars) shows empty state without executing search requests. Interim rules: default columns are first 5 columns from default list view, persisting in memory for current page session; 10 records per card; Sort By defaults to Modified Time desc with common system fields; field filter operators match list filter operators; empty query and loading show blank space, unexpected errors bubble to boundary.

### Module 2 gate

Closing QA: MEP-355 (re-walk and CTO approval). Milestone code reviews: MEP-356,
MEP-357. Baseline on `main` at `fd25861`. Closing fixes MEP-388, MEP-390 and MEP-395
landed after the MEP-355 walk and were verified in their own QA.

**Known gaps**

- **Later-module controls:** drawn in place and do nothing when clicked (board
  decision, MEP-292): tags, email, call icon, campaign, note / attachment /
  activity cards, Share (M11), Print Preview (M6), Contact Image (M6), Vendor lookup.
- **Activity badges:** Open / Closed Activities counts and the list activity badge
  appear when activity data arrives in M5.
- **Deals rows in search:** layer group titles show record ids instead of deal
  names until the Deals screen definition ships in M4.
- **Merge:** no note, attachment, or activity transfer and no email notification
  (each belongs to its module).
- **Approve Contacts:** not observed in reference captures; opens the web form submissions
  waiting for approval (ADR 0019 §3.7.1), as for Leads and Cases. Drafts lists the user's half-filled wizards (P2-WZ-07). Hierarchy View on Reporting Contacts (D-90) opens Contact Hierarchy modal with interim rules (MEP-421).
- **Shell:** only Home, Leads, Contacts, and Accounts; other tabs arrive with
  their modules.
- **Database adapter** is not wired (ADR 0002 measurement pending); Contacts runs on
  the fixture record service.

**Interim rules**

- **Contact Hierarchy modal (D-90, MEP-421):** Contact hierarchy modal opens from Reporting Contacts card. Interim rules 1–9: tree of contact's account (root = Account_Name); if contact has no account, no account row is drawn, manager (if any) is at top, contact under manager, direct reports under contact; no badge/highlight for current contact; contact links navigate to contact detail; X, Escape, and backdrop click dismiss modal and restore focus; Loading... and RelatedRecordsListError states; pagination reads up to 500 contacts in pages of 100 with fields projection (Full_Name, Reporting_To, Account_Name). Unobserved aspects: empty state, depth limit, hover-only controls, close outcome, link target, and D-90's own opened state in reference captures. Multilevel account-company tree (Member Accounts) is explicitly out of scope.
- Manual merge: the user picks the master record; bulk cleanup picks the record
  with the most recent activity as master.
- Merged-record creation metadata comes from the oldest record in the group (spec
  text overrides the conflicting screenshot).
- An empty value is not a merge conflict. "Do it later" only closes the popup;
  merged / removed count wording is ours.
- Search history lives in the browser; queries need at least three characters and
  a 300 ms debounce; advanced search shows ten records per card and keeps default
  columns for the session.
- Form validation, Save and New, cancel, and clone; list selection bar, page size,
  and empty state follow the Leads patterns.

**Open items**

- Route and search module constants, and the Share / Print Preview rows closing the
  menu when clicked: **closed (MEP-383)**.
- Shared-component visual differences with Leads (Last Update placement, portrait
  initials vs silhouette, Edit Page Layout placement, Client Script tab colour):
  end-of-project batch in MEP-281.
- **Do it later** on the deduplicate conflict popup was not clicked in the closing
  walk; covered by automated tests only.
- When the database adapter lands, search and merge contract tests will run against
  it; no rework is expected.

## Module 3 — Accounts

Specs: `accounts.md`, `accounts-record-detail.md`, `accounts-form.md`. Closing QA in
MEP-384 walked the three implementation areas below against the cited spec inventories
and the reference captures.

### Accounts record detail — done; QA MEP-384 (MEP-342); fixes MEP-391, MEP-393, MEP-394

| Inventory | Implementation | Verification |
| --- | --- | --- |
| AD-01–AD-09, AD-32–AD-35, AD-99 | Shared record header; building placeholder (M6), Website link; Send Email opens the compose window; Last Update on the tab row with clock icon (MEP-394); prev/next from list context | `e2e/accounts-detail.spec.ts`; `accounts-last-update.test.ts` |
| AD-07.1–AD-07.13 | Accounts More Options menu (no Run Macro / Enroll to Cadence); Clone and Delete; Find and Merge Duplicates opens the shared merge flow (MEP-393, after MEP-384 walk) | Accounts detail e2e; `record-page-table.test.tsx` |
| AD-37–AD-41, AD-100, AD-103–AD-104 | Business card, Contacts summary, details; call icons (M5, inert) | Accounts detail e2e; detail section tests |
| AD-159–AD-162 | Timeline History only; filter and upcoming actions (M12, inert) | Accounts detail e2e. **Populated history rows: e2e "Timeline History shows a row after an inline edit" checks the v9 stream after saving and after reload (MEP-875).** |
| AD-10–AD-31, AD-96–AD-102, AD-98 | Accounts related-list rail and cards; Open and Closed Activities cards draw no count badge when the card holds zero records (MEP-394); Contacts badge from service counts | Related-list tests; accounts detail e2e. Related-list query failures show an error state instead of an empty list (MEP-391) |
| AD-115–AD-120, AD-154 | Contacts card data and New prefill; Member Accounts card with Account Owner display names (MEP-393), New prefill, and active rail plus (MEP-387); Hierarchy View opens Contact Hierarchy modal (AD-115, MEP-421) | Accounts detail e2e |
| AD-112–AD-114 | Deals rail plus and Deals card: the Deals whose Account Name is this record (interim columns: All Deals view); New Deal opens the Deal create form with Account Name prefilled; Assign is handler-less like the Contacts card Assign (MEP-415) | `e2e/accounts-detail.spec.ts`; `accounts-related-lists.test.tsx`, `related-deals-card-body.test.tsx` |
| AD-163–AD-164 | Contact Hierarchy modal Close Modal button (AD-163) and indented contact links (AD-164, MEP-421) | `contact-hierarchy-modal.test.tsx`, `e2e/accounts-detail.spec.ts` |

Share (M11) and Print Preview (M6) are later-module controls in More Options (same as
Contacts; open states not observed in reference captures). **Hierarchy View (AD-115):**
opens Contact Hierarchy modal (MEP-421, seen in m3h-hierarchy-open). Notes rail badge
omitted when count is zero. Billing/Shipping and lower detail field order follow Contacts
address interim rules. Contacts detail Account subtitle and Account Name links to Accounts
detail were walked in MEP-384 (L-43 / D-03 / D-39 cross-check).

### Accounts create / edit / clone form — done; QA MEP-384 (MEP-341); fixes MEP-389, MEP-394

| Inventory | Implementation | Verification |
| --- | --- | --- |
| AF-01–AF-04, AF-47 | Shared form strip with `Create Account`; Edit Page Layout beside the title and Client Script tab (they open the settings of the module, MEP-394) | `e2e/accounts-form.spec.ts`; inventory chrome tests |
| AF-05 | Account Image building placeholder above the title (M6, inert; silhouette separate from label, MEP-394) | `profileImageLaterModule` + `profileImageIcon` on the Accounts definition; accounts form e2e |
| AF-06–AF-24 | Spec eight-row Account Information grid; owner picker, Parent Account lookup, four picklists, currency prefix and passive information icon, numeric and bigint entries; Account Number loads and saves on edit (MEP-389) | Module definition, shared form tests; accounts form e2e |
| AF-11.1–AF-11.18 | Observed record-picker chrome on the Parent Account dialog | `select-record-dialog.test.tsx`; accounts form e2e |
| AF-13.1–AF-13.8 | Searchable Account Type panel (`searchablePicklists` form rule) | accounts form e2e |
| AF-25–AF-43 | Billing and Shipping address groups; Copy Address; Clear All per group | Dual-address rendering; accounts form e2e |
| AF-30.1, AF-35.1–AF-35.8 | State list with only `-None-` while Country is unset; country panel search and options | Shared composite input tests |
| AF-44 | Description Information textarea | Shared form section |
| AF-45–AF-46 | Form footer view controls (the custom page opens a new form design; Standard View lists the views of the form) | Inventory footer on the Accounts form. **AF-45 – AF-46: e2e "form footer view controls draw below the fold" and "the form's setup controls open the settings of accounts"** |

Connected To is omitted on create (metadata-enabled but absent from the reference form captures).
Registering Accounts retires the transitional inert state of Account Name references: the Contacts
form lookup, the Contacts list cell and the Contacts detail now resolve to Account record links
(MEP-384 Contacts cross-check). Account Number (`bigint`) draws the single-line numeric entry
with the integer validation rule and is written as decimal text, the only shape the service
accepts for a long integer.

`laterModule`: AF-05 image (M6), AF-11.16 picker handset (M5), AF-01/AF-45/AF-46/AF-47 customization
and automation (M11). Drawn without handlers (never exercised in the capture): AF-11.3 New Account,
AF-11.4 table mark, AF-11.6/8/10/12 column options, AF-11.13 Filter, AF-16 currency information icon.
AF-48 Channels and AF-49 Threads (`?`, shell utility strip) are not painted by this task.

Interim rules (behaviour not observed in the reference, taken from the Contacts form): Copy Address
direction labels, error copy and focus order, unsaved-changes confirmation, save destination,
Save and New reset, the whole Edit Account form and the clone rule.

### Accounts list — done; QA MEP-384 (MEP-340)

| Inventory | Implementation | Verification |
| --- | --- | --- |
| SH-15 | Registered in registry.ts beneath Contacts; list and detail routes resolve Accounts definition | `registry.test.ts`, `definition.test.ts`, `accounts-list.spec.ts` |
| AL-01, AL-52 | Pinned view tab strip supporting "All Accounts" and "All Locked Accounts" tabs alongside view pill | `view-tab-strip.test.tsx`, `accounts-list.spec.ts` |
| AL-02, AL-02.2–AL-02.9 | View ellipsis menu with 8 stock views in reference CRM order; custom view switching | `view-tab-strip.test.tsx`, `accounts-list.spec.ts` |
| AL-02.10–AL-02.12 | Customization items in view menu: Dropdown toggle, New Custom View (M11), Manage Custom View (M11) | `view-tab-strip.test.tsx`. **AL-02.10: e2e "Accounts view menu: show custom views as Dropdown stays inert"** (item is inert; the strip never switches to a dropdown) |
| AL-03, AL-64 | Filter toggle button, list refresh button | `accounts-list.spec.ts` |
| AL-04 | Sort popover by Account Name and field dictionary labels | `accounts-list.spec.ts`, `list-config.test.ts` |
| AL-05–AL-11 | Seven shared view type icons: List, Kanban, Sheet, Chart, Timeline, Two horizontal bars, Down chevron | Shared component tests. AL-06 – AL-10 open their presentation; AL-11 stays inert (contents unknown) |
| AL-12, AL-13 | Create Account primary button; attached arrow dropdown (M6, inert) | `accounts-list.spec.ts` |
| AL-14.1–AL-14.10 | 10 Actions menu items in reference order; Mass Update and Deduplicate Accounts dialogs open from Actions | `accounts-list.spec.ts`. Drafts opens the drafts page, Print View its submenu; same as Contacts |
| AL-15, AL-16, AL-20–AL-25 | System defined filter rows including Locked, Record Action, Related Records Action, Touched Records, Untouched Records, and Cadences; no Activities/Campaigns/Latest Email Status (L-17–L-19 absent) | `list-filters.test.ts`, `accounts-list.spec.ts`. AL-20 – AL-24: rows drawn disabled; open filter behaviour not observed (same as Contacts) |
| AL-26, AL-27, AL-53–AL-59 | Field filters with search and visible field rows (Account Name, Account Number, Account Owner, Account Site, Account Type, Annual Revenue, Billing Address, Billing Address - City; L-28–L-31 absent); no "Filter By Related Modules" | `list-filters.test.ts`, `accounts-list.spec.ts` |
| AL-33 | View Settings gear button (M11, inert) | `accounts-list.spec.ts` |
| AL-34, AL-40 | Header and row-level selection checkboxes; selection bar integration | `accounts-list.spec.ts` |
| AL-35, AL-39, AL-60, AL-61 | Columns: Account Name, Phone, Website, Account Owner | `record-table.test.tsx`, `accounts-list.spec.ts` |
| AL-36 | Alphabet filter (A-Z, All) on Account Name link column | `accounts-list.spec.ts` |
| AL-42 | Account Name row link navigates to record detail route | `accounts-list.spec.ts` |
| AL-45, AL-46 | Row three dots button; note bubble button (M6, inert) | `record-table.test.tsx`, `accounts-list.spec.ts` |
| AL-48–AL-51 | Pagination: count, page size, next/previous links | `accounts-list.spec.ts` |
| AL-62 | Handset call icon button next to Phone value (M5, inert) | `record-table.test.tsx`, `accounts-list.spec.ts` |
| AL-63 | Website cell renders active clickable hyperlink with https:// normalization | `cell-value.test.tsx`, `accounts-list.spec.ts` |

Later-module controls: Create Account arrow M6; view customization M11;
Cadences P3; View Settings M11; handset icon M5; notes M6; Manage Tags M6;
Export Accounts M6; Create Client Script M11; Sheet view P3.
Absent from Contacts: L-17–L-19, L-28–L-31, L-37–L-38, L-41, L-43–L-44, L-47 (no row activity pulse or badge column space; selection checkbox is immediately before Account Name).
Mass action flows (Mass Update, Change Owner, Delete Account) wire to selection bar dialogs.
Contacts Account Name lookup cells link to `/tab/Accounts/:id` active record routes (MEP-384
Contacts cross-check). Global search with Accounts selected navigates to detail (MEP-384).

### Module 3 gate

Closing QA: MEP-384 (walk and CTO approval). Milestone code reviews: MEP-385, MEP-386.
Baseline on `main` at `4a8a014`. Closing fixes MEP-387, MEP-389, MEP-391, MEP-393, MEP-394,
and MEP-392 landed after the MEP-384 walk and were verified in their own QA (MEP-393 and
MEP-394 were approved but not yet on `main` when the gate summary was written; both have
merged since).

**Known gaps**

- **Later-module controls (M5+):** activity, note, attachment, and email / product card
  behaviour; page layout and Sheet view remain drawn in place, dimmed with "Not available yet". The Deals card and its rail row are active since MEP-415; Assign stays
  handler-less, same as the Contacts card Assign.
- **Not observed open in reference captures (same state as Contacts):** Share, Print Preview,
  the five system filters (Locked, Record Action, Related Records Action,
  Touched Records, Untouched Records), and non-list view type icons.
- **Hierarchy View (AD-115):** implemented in MEP-421; opens Contact Hierarchy modal with interim rules 1–9.
- Connected To is omitted on the create form; synthetic seed data has no populated Timeline
  history (empty shell was walked).
- **Not walked in closing QA:** show custom views as a dropdown (AL-02.10) and form footer
  view controls below the fold (AF-45 – AF-46).

**Interim rules**

- **Contact Hierarchy modal (AD-115, MEP-421):** Contact hierarchy modal opens from Contacts card. Interim rules 1–9: root = account; contacts of account fetched with Account_Name = account; Reporting_To in set nests under parent; cycle protection ensures single render and fallback to root; siblings sorted by Full_Name ascending; empty state renders only root account row with no empty text; contact links navigate to contact detail; X, Escape, and backdrop click dismiss modal and restore focus; Loading... and RelatedRecordsListError states; pagination reads up to 500 contacts in pages of 100 with fields projection (Full_Name, Reporting_To, Account_Name). Unobserved aspects: empty state, depth limit, hover-only controls, close outcome, link target, and D-90's own opened state in reference captures. Multilevel account-company tree (Member Accounts) is explicitly out of scope.
- More Options, delete confirmation, Timeline shell, record page footer, and form error copy,
  focus order, unsaved-changes handling, post-save destination, Save and New, and Copy Address
  directions follow the Contacts patterns.
- Billing and Shipping addresses use the Contacts address component; Choose Account uses the
  same record picker as Parent Account.
- Member Accounts columns come from the All Accounts view; the Contacts summary shows the first
  contact; the email card uses the `Sent` label; sort labels come from the field dictionary.

**Open items**

- **Board question (gate card):** resolved in MEP-421; Hierarchy View opens Contact Hierarchy modal based on m3h-hierarchy-open capture and interim rules 1–9.
- Assigning a parent account to itself or into a cycle is not blocked; the reference rule was
  not observed and none was invented.
- Related-list cards cap at 100 records with no pagination; reference behaviour above that cap
  was not captured; the same cap applies to the Contacts card.
- Closing QA screenshots predate the fix tasks; corrected rows were verified in fix QA, not in
  a full Module 3 re-walk.
- The database adapter is not wired (ADR 0002, MEP-40); Accounts runs on the fixture record
  service.

## Module 4 — Deals

Specs: `deals.md`, `deals-record-detail.md`, `deals-form.md`, `deals-pipeline.md` (stage transitions), shared `record-detail.md` and `accounts-record-detail.md` behaviour.

### Deals list — done; QA MEP-451 (MEP-410)

Inventory is SH-16 and DL-01–DL-27, DL-65–DL-69. Board controls DL-70–DL-81 are covered under Deals stage board (DP-70–DP-81).
DL-18 is not in the Deals inventory (the Campaigns system filter is absent).

| Inventory | Implementation | Verification |
| --- | --- | --- |
| SH-16 | Deals rail link under Accounts | `registry.test.ts`, `shell.spec.ts`, `deals-list.spec.ts` |
| DL-01 | Single pinned tab, All Deals | `list-config.test.ts`, `deals-list.spec.ts` |
| DL-02 | View menu: 11 service views plus the shared menu controls; My Deals omits Owner | `deals.test.ts`, `deals-list.spec.ts` |
| DL-03 | Filter toggle | shared list toolbar, `deals-list.spec.ts` |
| DL-04 | Sort by Deal Name | `list-config.test.ts`, `deals-list.spec.ts` |
| DL-05–DL-11 | Seven view-type icons. Default presentation is Board (DP-06); List (DP-05) switches to table | `view-type-switcher.test.tsx`, `deals-list.spec.ts`, `deals-board.spec.ts` |
| DL-12 | Create Deal opens the create route | `list-config.test.ts`, `deals-list.spec.ts` |
| DL-13 | Create arrow, M6, inert | `deals-list.spec.ts` |
| DL-14 | Actions menu: on the board the eight observed rows (ends after Export Deals); the table adds client script, sheet and print as Accounts does | `list-config.test.ts`, `deals-list.spec.ts` |
| DL-15–DL-16 | Filter search and System Defined Filters toggle | `deals-list.spec.ts` |
| DL-17, DL-19–DL-25 | System rows in capture order; all of them work | `list-filters.test.ts`, `deals-list.spec.ts` |
| DL-26, DL-27, DL-65–DL-69 | Field rows: Account Name, Amount, Campaign Source (M7, inert), Closing Date, Connected To, Contact Name, then remaining metadata fields | `list-filters.test.ts`, `deals-list.spec.ts` |

Temporary table rules (not painted in the Deals capture; Accounts table behaviour): row selection, Deal Name alphabet menu, pagination and total, refresh, row menu, Deal Name detail link, Account Name and Contact Name links, Amount drawn like the board card (`TRY 31,800.00`, empty stays empty; Deals only), Closing Date through the shared date cell (`Sep 26, 2026`, while board cards draw `dd.MM.yyyy`; the difference is a temporary rule), Stage as plain text. Selection, alphabet, paging, both links and the Amount filter are covered by `deals-list.spec.ts`.

Later-module controls: DL-13 M6; DL-17 M5; DL-19 M10; DL-25 P3; DL-66 M7; Create Client Script M11; Sheet view P3. View Settings, Manage Tags, Export Deals, Drafts and Deduplicate Deals work; Print View prints the table.

### Deals record detail — done; QA MEP-453 (MEP-412)

| Area | Inventory | Tests |
| --- | --- | --- |
| Header, tags, actions | DD-01, DD-04–DD-07, DD-90 | `deals-detail.spec.ts` |
| Related-list rail | DD-10–DD-31 (Deals entries), DD-54–DD-58 (badges per spec) | `deals-detail.spec.ts`, `deals-related-lists.test.tsx` |
| Tabs and last update | DD-32–DD-35 | `deals-detail.spec.ts` |
| Stage bar and verify dialog | DD-60–DD-65, DD-91–DD-92 | `deals-detail.spec.ts`, `stage-bar.test.tsx` |
| Business card | DD-66 (card fields) | `deals-detail.spec.ts`, `deals-detail-sections.test.ts` |
| Contact Person summary | DD-66–DD-68 | `deals-detail.spec.ts` |
| Details and inline edit | Deal Information, Description Information | `deals-detail.spec.ts` |
| More Options | DD-07.1–DD-07.15 | `record-page-table.test.tsx`, `deals-detail.spec.ts` |
| Timeline | DD-70–DD-72 | `deals-detail.spec.ts`, `deals-timeline.test.ts` |
| SALES SUMMARY rail section | Lead Conversion Time, Sales Cycle Duration | `deals-detail.spec.ts` |

Next Action summary (DD-69) omitted until Activities (M5). Related-card interiors deferred to the lower-half issue.

### Deals record detail — related cards and lower half — done; QA MEP-453 (MEP-414)

| Area | Inventory | Tests |
| --- | --- | --- |
| Related-list card set | DD-93–DD-149 (card headers, controls, columns, footer DD-147–DD-149) | `deals-related-lists.test.tsx`, `deals-detail.spec.ts` |
| Stage History data | DD-99–DD-106, DD-57 rail badge | `deal-stage-history-card-body.tsx`, `deals-detail.spec.ts` |
| Contact Roles card rows + rail count | DD-125–DD-132, DD-58 | `contact-roles-card-body.test.tsx`, `deals-detail.spec.ts` |
| Scroll To Top | DD-98 | `deals-detail.spec.ts`, shared record detail e2e |
| Lower detail sections | Deal Information, Description Information | `deals-detail-sections.test.ts`, `deals-detail.spec.ts` |
| SALES SUMMARY | Lead Conversion Time, Sales Cycle Duration | `deals-detail.spec.ts` |

**Interim rules:** Quotes card upper controls follow Accounts (not observed in reference). Open Activities column selector uses the untranslated label from the capture (DD-111). Emails scope selector label differs from Accounts (DD-137). Contact Roles upper actions remain inert pending the dialog implementation (MEP-544).

### Deals create / edit / clone form — done; QA MEP-453 (MEP-440)

| Inventory | Implementation | Verification |
| --- | --- | --- |
| DF-01 | Edit Page Layout beside the form title (opens the settings of the module) | shared form chrome, `e2e/deals-form.spec.ts` |
| DF-02–DF-04 | Cancel, Save and New, Save in the title strip's right group | `e2e/deals-form.spec.ts` |
| DF-05, DF-06 | Deal Owner field on the session owner, with the Select User dialog behind its lookup icon | `e2e/deals-form.spec.ts`, `select-user-dialog.spec.ts` |
| DF-07 | Deal Name input with its required marker | `e2e/deals-form.spec.ts` |
| DF-08, DF-09 | Account Name lookup entry plus the Choose Account picker re-used from the Accounts form | `e2e/deals-form.spec.ts` |
| DF-10, DF-11, DF-12 | Type, Next Step and Lead Source in the spec's left column | `e2e/deals-form.spec.ts`, `deals-form-rules.test.ts` |
| DF-13, DF-14 | Contact Name lookup entry with the same picker shape, titled Choose Contact and searched by Contact Name | `e2e/deals-form.spec.ts`, `deals-form-rules.test.ts` |
| DF-15, DF-16, DF-17 | Amount with the home-currency prefix and the information icon (icon drawn without a handler) | `e2e/deals-form.spec.ts` |
| DF-18 | Closing Date on the shared masked date entry (DD.MM.YYYY) | `e2e/deals-form.spec.ts`, `field-input.test.tsx` |
| DF-19 | Stage select holding the nine metadata stages in order | `e2e/deals-form.spec.ts`, `deals-form-rules.test.ts` |
| DF-20 | Probability (%) as a bounded integer entry, refilled by the selected stage's metadata probability and still editable by hand | `deals-form-rules.test.ts`, `form-model.test.ts`, `field-input.test.tsx`, `e2e/deals-form.spec.ts` |
| DF-21, DF-21.1, DF-21.2 | Expected Revenue read-only with its own currency prefix and lock; never computed in the form | `e2e/deals-form.spec.ts` |
| DF-23, DF-24 | Campaign Source entry and lookup icon drawn in place, inert (M7 `laterModule`) | `e2e/deals-form.spec.ts`, `field-input.test.tsx` |
| DF-25, DF-29 | Description multiline editor with its lower-right resize grip | `e2e/deals-form.spec.ts` |
| DF-26, DF-27 | Form footer: Create Form Views label with Standard View and Create a custom form page (the custom page opens a new form design; Standard View lists the views of the form) | `e2e/deals-form.spec.ts` |
| DF-28 | Client Script tab on the page's right edge (opens the settings of the module) | `e2e/deals-form.spec.ts` |
| — | Create-route query-parameter prefill (Stage, Account_Name, Contact_Name and any other create-visible field) | `create-prefill-params.test.ts`, `e2e/deals-form.spec.ts` |
| — | Edit on a lost stage paints Reason For Loss under Stage; other stages and create leave it out | `deals-form-rules.test.ts`, `form-model.test.ts`, `e2e/deals-form.spec.ts` |
| — | Deals registered in the module registry: nav rail, Create Records row, module search result and all six routes | `registry.test.ts`, `shell.test.tsx`, `create-records.test.tsx`, `global-search.test.tsx`, `e2e/shell.spec.ts` |

Interim rules (behaviour the capture did not observe): error copy, focus order,
unsaved-changes confirmation, save destination and Save and New reset taken from
the Accounts form; the whole Edit Deal form; the Choose Contact picker's
configuration; Probability's 0–100 range; a stage prefilled through a query
parameter refilling Probability.

Known gaps: DF-23 and DF-24 belong to Campaigns (M7) — drawn in place, inert. The Amount information
icon is drawn without a handler because the capture never opened it. Expected
Revenue stays empty after a save: the write service produces no value for it, and
the formula is pipeline research (MEP-353), not this capture.

### Deals stage board — done; QA MEP-451 (MEP-413)

Inventory is DP-05, DP-06, DP-70–DP-81, DD-L01–DD-L03.

| Inventory | Implementation | Verification |
| --- | --- | --- |
| DP-05, DP-06 | Default presentation is `"board"` (DP-06 active). View switcher switches between board and list (table, DP-05) | `deals-board.spec.ts`, `deals-list.spec.ts`, `list-config.test.ts` |
| DP-70, DP-71 | Board toolbar: STAGEVIEW select (DP-70) and pencil settings icon button (DP-71) rendered inert | `deals-board.test.tsx`, `deals-board.spec.ts` |
| DP-72–DP-77 | All 9 metadata stages in order left to right. Column headers: Stage label (DP-72–74), count (DP-75), probability percentage (DP-76), Amount sum formatted as currency (DP-77) from `summarize({ groupBy: "Stage", sum: "Amount" })` | `deals-board.test.tsx`, `deals-board.spec.ts` |
| DP-78–DP-80 | Card rows in order: Deal Name link (DP-78), Stage text, Account Name link (DP-79), Deal Owner text, Contact Name link (DP-80), Amount currency, Closing Date (`dd.MM.yyyy`). Empty fields omitted. Column limit: list page size | `deals-board.test.tsx`, `deals-board.spec.ts` |
| DP-81 | Task icon (M5) omitted until activity module lands | CTO decision; deferred to M5 |
| DD-L01–DD-L03 | Column header selection checkbox (DD-L01), opposing arrow collapse/expand (DD-L03), and footer Create Deal button (DD-L02) with stage pre-selected (`writeRecordCreatePrefill`) | `record-board.tsx`, `deals-board.spec.ts` |
| Board drag & drop | Dragging card updates Stage. Moving into Closed Won / Closed Lost opens Verify Details dialog (`StageChangeDialog`: Amount, Closing Date, Stage, Reason for Loss for Lost). Save writes, Cancel rolls back. Service error rolls back card and shows danger toast | `deals-board.spec.ts`, `deals-board.tsx` |

Interim rules:
- Filter panel, views, and sort apply to board cards. Columns load their cards page by page; ticked cards bring up the selection bar.
- Column footer Create Deal sets session prefill and opens `/tab/Deals/create` with preselected Stage.
- Dragging cards between open stages calls `update("Deals", id, { Stage })` immediately. Dragging into terminal stages (Closed Won, Closed Lost, Closed Lost to Competition) opens the Verify Details dialog.

- Verify Details dialog on board shows the home currency symbol prefix (`TL` fallback), like record detail (DP-99).
- Board card Closing Date in an open stage before today draws in danger colour; today, later dates and closed stages stay plain (DP-80). Deal Name draws in the bold title weight (DP-78).
- Board presentation draws no refresh button; the table presentation keeps it.

### Deals links in earlier modules — done; QA MEP-453 (MEP-415)

`LIVE_MODULE_KEYS` carries M4, so every control keyed to Deals draws active: the Deals
card and rail row in Accounts and Contacts, the converted-deal lookup in Leads, and the
Deals entries in global and advanced search.

| Inventory | Implementation | Verification |
| --- | --- | --- |
| AD-112–AD-114 | Accounts Deals card data (Account Name filter), rail plus and New Deal prefill; Assign handler-less | `e2e/accounts-detail.spec.ts`, `accounts-related-lists.test.tsx` |
| D-14, D-56 | Contacts Deals card data (Contact Name filter) and New Deal prefill with Contact Name plus the person's Account Name | `e2e/contacts-detail.spec.ts`, `contacts-related-lists.test.tsx` |
| Card body | Shared `RelatedDealsCardBody`: default-view columns, Deal Name detail link, values through the shared field display | `related-deals-card-body.test.tsx` |
| S-10, S-15–S-18, S-30/S-31, S-42 | Deals is selectable in the module selector, its filter checkbox is active, its search rows link to Deal detail, and the stage chip draws unlocked | `global-search.test.tsx`, `advanced-search-*` tests |
| Leads Converted Deal | Generic lookup display resolves the registered Deals route; no Deals-keyed control is drawn in Leads | `field-value.test.tsx` (registered Deals lookup) |

Handler-less M4 controls: Accounts Deals card Assign (mirrors the Contacts card Assign),
advanced-search stage chip (reference behaviour is "display stage"). Leads conversion
itself is untouched; the seeded Leads records carry no converted references, so the
converted-deal link has no fixture to exercise.

### Module 4 gate

Closing QA: MEP-453 (Deals form, record detail, stage transitions, earlier module links; CTO approval) and MEP-451 (Deals list and stage board; CTO approval). Milestone code reviews: MEP-412, MEP-414, MEP-440, MEP-410, MEP-413, MEP-415. Baseline on `main` at `828d552`. Fixes MEP-469 verified on `main`.

**Known gaps**

- **Later-module controls (M5+):** activity, note, attachment, campaign, cases, email, customization, automation, and commerce controls (M5–M12, P2, P3) remain drawn in place and inert when clicked (`data-later-module`).
- **Contact Roles card (DD-125–DD-132):** rows (Contact Name and Account Name link to their detail pages, Phone, Email, Role Name) and the rail count badge (DD-58) are live; upper actions (Add Contacts Roles, Edit All, table icon) stay handler-less until MEP-544.
- **Accounts Deals card Assign (AD-113):** drawn handler-less, mirroring the Contacts card Assign.
- **Expected Revenue on form (DF-21):** read-only without a live client preview; the server computes `Amount × Probability / 100`, rounded to two decimals, after stage probability defaults, and returns the value after saving. Blank Amount yields `null`. This is an interim CTO rule because the exported metadata provides no formula. Seed, create, update, mass update and merge use the same Deals rule. CSV persistence is not implemented yet. Per Platform Lead decision MEP-673, client-supplied Expected_Revenue is rejected by shared read-only validation and stored values remain unchanged. Open gate question: this retains existing validation rather than the CTO wording requesting silent ignoring; confirm this interim difference at the module gate. Blank Probability follows existing stage-default rules; revenue uses the stored Probability.
- **Amount information icon (DF-17):** drawn without a handler (unopened in reference capture).
- **Advanced search stage chip (S-42):** chip renders stage label for display only; no interactive filtering.
- **Kanban configuration and multi-pipeline:** Kanban settings window (DP-90–DP-93, DP-103), Manage Kanban Views window (DP-95, DP-111, DP-112) and the create-mode Share this with choice (DP-110) are done; Stage is the only Categorize By option and Mono Color the only Header Style (DP-94 pending). Gaps: Manage Kanban Views has no reordering or deleting (movements not observed), Selected users is drawn disabled (user picker not observed), and the multi-pipeline selector (DP-96) and pipeline management came later (M11-PL-01, M11-PL-03).
- **Timeline history:** rows covered by the deals detail e2e "Timeline History shows a row after an inline edit" (MEP-1027).
- **Lead conversion choices:** notes and files move to the contact; open and closed activities keep the
  contact and gain the deal, or the account without one; campaign memberships and email links move to
  the contact; tags are copied to every target. A match is offered by company, email or full name, and
  a contact with the same email is preselected because contact emails are unique. A converted lead is
  read-only and opens its contact. The account's Notes card lists its contacts' and deals' notes too, so
  a carried-over note, which is stored once, shows there; the card's sort menu can limit the list to
  the account's own notes. Files, tags, closed activities and the preselection have no
  reference evidence.
- **New record from a picker:** "New <record>" opens the quick-create fields plus the required ones,
  prefilled with the searched text, and selects the saved record. Quotes and invoices need line items
  and offer no such button.
- **Leads converted deal:** generic lookup display resolves the registered Deals route; seeded Leads records carry no converted references.

**Interim rules**

- Stage board is the default presentation (`defaultPresentation: "board"`); the view switcher offers all six presentations.
- Stage board drag-and-drop between open stages updates Stage immediately; dragging into terminal stages (Closed Won, Closed Lost, Closed Lost to Competition) opens the Verify Details dialog.
- Verify Details dialog on record detail and board verifies Amount, Closing Date, Stage, and Reason for Loss (for Closed Lost / Lost to Competition) with home currency symbol (`TL`).
- Column footer `+ Create Deal` button on board sets session prefill (`writeRecordCreatePrefill`) and navigates to the create form with preselected Stage.
- Form field order for Deal Information follows the seven-row two-column spec layout; Reason For Loss is conditionally rendered under Stage only when the record's stage is in a lost category.
- Form validation, Save and New, unsaved-changes confirmation, save destination, error copy, and focus order follow the Accounts form patterns.
- Choose Account and Choose Contact record pickers use the shared modal picker shape; Stage selection automatically updates Probability (%) to metadata default (editable).
- Stage History card columns and Contact Roles columns follow the spec and capture order from left to right; Stage History rows record every stage transition with duration and timestamp.
- Accounts and Contacts detail Deals cards use the shared `RelatedDealsCardBody` with All Deals columns, filtered by parent record lookup.
- Deals table presentation follows Accounts table rules (row selection, Deal Name alphabet menu, pagination, refresh, row menu).
- Board card Closing Date in an open stage before today draws in danger colour; today, later dates and closed stages stay plain (DP-80). Deal Name draws in the bold title weight (DP-78).
- Board presentation draws no refresh button; the table presentation keeps it.

**Open items**

- **Board card Deal Name emphasis (DP-78):** resolved in MEP-469 with bold title styling.
- **Verify Details dialog currency on board (DP-99):** resolved in MEP-469 with home currency symbol.
- **Overdue Closing Date styling on board (DP-80):** resolved in MEP-469 with danger colour tone.
- **Table Amount formatting:** resolved in MEP-469 with currency formatting.
- **Board toolbar refresh button:** resolved in MEP-469 by removing refresh icon from board presentation.
- Shared component visual differences with Leads / Contacts to be handled in end-of-project polish.
- Database adapter remains unwired (ADR 0002, MEP-40); Deals runs on fixture record service.
- Record detail fixes after closing QA (stage terminal buttons, rail order, Contact Person title, Stage History cells): resolved in MEP-493.


## Module 5 — Activities

### Tasks list — done; QA MEP-940 (MEP-459)

Inventory is SH-20, TL-01 – TL-66, TL-02.1 – TL-02.20, TL-14.1 – TL-14.6.

| Area | Inventory | Tests |
| --- | --- | --- |
| Shell entry | SH-19, SH-20 (Tasks is the first entry of the Activities group) | `tasks-list.spec.ts`, `definition.test.ts` |
| View strip and menu | TL-01, TL-02, TL-02.1 – TL-02.20 (Search filters rows by name; interim) | `tasks-list.spec.ts`, `view-tab-strip.test.tsx` |
| Toolbar | TL-03 – TL-13, TL-65 (no Sheet tile; Import Tasks is now live) | `tasks-list.spec.ts`, `list-config.test.ts` |
| Actions | TL-14, TL-14.1 – TL-14.6 (Export Tasks now opens the export dialog) | `tasks-list.spec.ts`, `list-config.test.ts` |
| Filter panel | TL-15 – TL-26, TL-53 – TL-61, TL-66 (no Activities, Latest Email Status, Cadences, related-modules group) | `tasks-list.spec.ts`, `list-filters.test.ts` |
| Table and footer | TL-33 – TL-42, TL-62 – TL-64, TL-48 – TL-51 (TL-33 `laterModule` M11) | `tasks-list.spec.ts` |

Interim rules: selection bar, page size, empty state and row actions follow Accounts;
Related To and Contact Name link to the related record when the target module is registered.
Closing QA walked the list, view menu, filters, paging, record link and current
import/export entries against the saved Tasks list capture. The Tasks list
inventory and column order matched at 1470 × 835. Dedicated detail and form
screens are now live.


### Tasks record detail — done; QA MEP-940 (MEP-591, MEP-473)

| Area | Inventory | Evidence |
| --- | --- | --- |
| Header, tags, Close Task, Edit, More Options | TD-01, TD-04–TD-09 | `tasks-detail.spec.ts` |
| Tabs, last update, Timeline empty state | TD-33–TD-35 | `tasks-detail.spec.ts` |
| Business card, detail sections, Related To suffix | TD-36–TD-46 | `tasks-detail.spec.ts`, `tasks-detail-sections.test.ts` |
| Right panel: person, Deal Summary, Open Activities | TD-50–TD-73 | `tasks-detail.spec.ts`, `activity-relation-panel.test.tsx` |

Interim rules: Close Task shows only while the task is open, opens no confirmation and
updates Status through the record service (errors show a toast); the right panel's Deal
Summary and the Open Activities counts are read live for the related Contact (Deals through
the Deals list, open Tasks / Meetings / Calls through the activity lists); "+ New" and the
panel search icons draw without handlers; Add Tags and Conversations are drawn as later-module controls.

Closing QA walked the header, More Options, Overview/Timeline, business card,
Task Information and right panel against `m5d-task-main`, `m5d-task-more` and
`m5d-task-timeline`. The business card field order is Priority, Due Date,
Status, Related To, Task Owner; Task Information begins Task Owner, Subject,
Due Date, Contact Name, Related To. Close Task saves Completed and removes
the command. **Open finding:** Due Date displays an English month name in
detail while the reference displays `dd.MM.yyyy`; the Meetings/Calls detail
date fix tracked separately does not cover Tasks.


### Activities screens — side-by-side visual check (board decision MEP-570, 2026-10-14 and 2026-10-15)

From now on, QA and the approver do not approve any Activities screen — including forms
(Create/Edit page or dialog), list views, and record detail — until they have opened our screen
at the same CSS viewport (1470 × 835, DPR 2), put our screenshot next to the reference capture,
and ticked every row of the spec's measured inventory (`research/specs/activities-form.md`,
`activities.md`, and `activities-record-detail.md`). Components and layouts from
Leads/Accounts/Contacts/Deals must never be copied as-is into Activities screens.

Our screenshot is uploaded to the task as an attachment; the reference image never enters the
repo or task (only its research workspace path is referenced). The result of each comparison (✓
per verified row) is recorded below and in the review comments. `apps/web/e2e/activities-form-visual.spec.ts`
guards the measured values and absence of copied chrome for Task Create/Edit, Meeting window and
full form, Call Create/Edit, and Activities lists/detail.

#### Task and Meeting form screens — measured comparison result

| Screen / Area | Measured inventory | Verified result | Evidence |
| --- | --- | --- | --- |
| Task Create & Edit: Header & placement | Requirements 1–3: Pale #EEF1F9 title band y=50–113; 548 px column x=332–880; 590 px blank right area; #313949 section headings | ✓ Matched | `activities-form-visual.spec.ts`, `tasks-form.spec.ts` |
| Task Create & Edit: Columns & styling | Requirements 4–6: Left-aligned labels x=332; values start x=551; unboxed rows; 1 px #DCDBEE underline spanning label and value | ✓ Matched | `activities-form-visual.spec.ts` |
| Task Create & Edit: Required indicator | Requirement 7: 25 × 2 px horizontal #F27B77 red segment at row left edge under Subject | ✓ Matched | `activities-form-visual.spec.ts` |
| Task Create & Edit: Lookups & selects | Requirements 8–10: Contact/Account label type selector with magnifying-glass icon at x=859; short Status (103 px) & Priority (59 px) spans; DD.MM.YYYY Due Date without calendar glyph | ✓ Matched | `activities-form-visual.spec.ts`, `tasks-form.spec.ts` |
| Task Create & Edit: Toggles & Description | Requirements 11–12: Bare 28 × 15 switches for Reminder & Repeat with no adjacent text; underlined textarea with 7 × 7 resize grip | ✓ Matched | `activities-form-visual.spec.ts`, `tasks-form.spec.ts` |
| Task Create & Edit: Form chrome | Requirement 14: No "Create Form Views", no "Client Script" tab | ✓ Matched | `activities-form-visual.spec.ts` |
| Meeting Information dialog: Modal & grid | Requirements 1–4: Centered 500 px modal at x=485; 418 px lines from x=515 to 933; labels left at x=515, values start at x=682; 50 px pitch | ✓ Matched | `activities-form-visual.spec.ts`, `meeting-information-dialog.tsx` |
| Meeting Information dialog: Fields & controls | Requirements 5–11: Unboxed rows; 25 × 2 px red marker; All day 15 × 15 checkbox; Date and time on one line 10 px apart; Cancel and Save only (no Save and New) | ✓ Matched | `activities-form-visual.spec.ts`, `meeting-information-dialog.tsx` |
| Meeting Full Form (Add more details) | Requirements 1–14: Expands to full form with Repeat and Description; no copied form chrome | ✓ Matched | `activities-form-visual.spec.ts` |
| Call Create & Edit: Geometry & chrome | Call spec requirements 1–14 (measured): boxed fields, right-aligned labels x≈515, 531 px field box at x=534.5, 3 px vertical required bar, wide Type/Status selects, no Client Script / Create Form Views, no Repeat, magnifier on Related To | ✓ Call-specific layout variant. Edit equals Create is an open question (Edit not observed in the reference) | `activities-form-visual.spec.ts` (measured Call layout, Create and Edit), `calls-form.spec.ts` |
| Activities Lists & Detail: Copied chrome | MEP-590/591 blockers: No Related List rail (`[data-record-rail]`), no rail collapse toggle (`[data-record-rail-control]`), no copied form chrome | ✓ Matched | `activities-form-visual.spec.ts`, `tasks-detail.spec.ts` |


### Meetings and Calls lists — done; QA MEP-939 (MEP-503, MEP-462, MEP-463, MEP-504, MEP-484)

| Area | Result |
| --- | --- |
| Activities nav group, single All Meetings / All Calls tab, view menu, view-type tiles, Filter panel, Create button with chevron, Actions menu, default columns, paging, record open and back | ✓ Walked; matches the reference |
| Row selection bar (Send Email, Tags, Mass Update, more) | ✓ Walked on Calls; text "1 Record Selected." starts flush against the sidebar edge (low; shared bar, Leads not re-checked) |
| List activity ribbon on Leads, Contacts (and none on Accounts, Deals) | ✓ Walked; ribbon count matches the Open Activities card on the lead record |
| Global search heading and rows for Meetings and Calls; advanced search | ✓ Headings filled (advanced search covered by `advanced-search.spec.ts`, not walked by hand) |
| Meetings / Calls detail date format | ✗ Open: detail shows "Oct 19, 2026, 11:20 AM" while the list and the reference use `19.10.2026 11:20 AM` |

### Calls record detail — done; QA MEP-939 (MEP-508)

| Area | Inventory | Evidence |
| --- | --- | --- |
| Header, title link, phone glyph, tags, Reschedule Call, Down arrow, More Options | CD-01, CD-02, CD-04, CD-05, CD-05.1, CD-07, CD-08, CD-09 | `calls-detail.spec.ts`, `calls-record-header.test.ts`, `calls-reschedule.test.ts` |
| More Options menu (Edit, Share, Delete, Print Preview, Send Email) | CD-07.1–CD-07.5 | `calls-detail.spec.ts`, `record-page-table.test.tsx` |
| Tabs, last update, Timeline empty state | CD-33–CD-35 | `calls-detail.spec.ts`, `calls-timeline.test.ts` |
| Business card, detail sections, Call For / Related To suffixes | CD-36, CD-39, CD-41, CD-42, CD-46 | `calls-detail.spec.ts`, `calls-detail-sections.test.ts` |
| Right panel: person, Deal Summary ("No Deals found"), Open Activities, phone call icon | CD-50–CD-52, CD-54–CD-58, CD-60, CD-61, CD-63–CD-70 | `calls-detail.spec.ts` |

Interim rules: Reschedule Call (CD-05) and Down arrow (CD-05.1) render without handlers only when `Outgoing_Call_Status` is one of `Scheduled`, `Overdue`, or `Cancelled`; the header Edit button is suppressed (Edit is located in More Options CD-07.1); Call For contact link (CD-02) and Related To (CD-39/CD-46) display their plural module suffix (`- Contacts`, `- Deals`, `- Accounts`); right panel renders single phone call action (TD-59 mobile absent) and Deal Summary displays "No Deals found" (CD-61); later-module controls (Add Tags CD-04 M6, Share CD-07.2 M11, Print Preview CD-07.4 M6, Send Email CD-07.5/CD-55/CD-57 M10, Conversations CD-52 M10, More Info CD-60 M2) draw in place and stay inert.

### Meetings record detail — done; QA MEP-939 (MEP-507)

| Area | Inventory | Evidence |
| --- | --- | --- |
| Back, tags, Edit, More Options and record navigation | MD-01, MD-04, MD-06–MD-09 | `meetings-detail.spec.ts` |
| Overview, Timeline and tab-row Last Update | MD-33–MD-35 | `meetings-detail.spec.ts` |
| Static business card, Related To suffix and Contact Name link | MD-39, MD-45 | `meetings-detail.spec.ts`, `meetings-detail-sections.test.ts` |
| Participants between business card and details; Add without handler | MD-47, MD-41 | `meetings-detail.spec.ts` |
| More Options: rows of the module table | MD-07.1–MD-07.6 | `meetings-detail.spec.ts`, `record-page-table.test.tsx` |
| Person, Info/Conversations, Deal Summary and Open Activities | MD-50–MD-52, MD-54–MD-70 | `meetings-detail.spec.ts`; existing Tasks relation panel |

Edit uses the registered shared Meetings form route. Inline editing in detail sections and
Last Update reuse Deals rules; the business card is static. Add Tags is M6; the existing
menu retains Share/Create Button as M11 and Print Preview as M6. Conversations and
the Email link are M10; Send Email opens the compose window. Export Meeting and participant Add have no handlers. Relation panel
counts and data loading follow Tasks; Meetings/Calls counts remain the existing zero fallback.
Offscreen details and Timeline use the shared metadata-driven presentation. History reads the v9 event stream (MEP-875); seeded records can have no history.

Interim decision MEP-517: Participants reads array emptiness only. Empty/invalid values
show No participant found; a populated opaque array shows a blank body with heading/Add,
without interpreting any entries or inventing names. The populated appearance/item schema
remains an open question for the corresponding research/contract work.

### Meetings create and edit — done; QA MEP-940 (MEP-509)

Inventory is MF-01 – MF-15 and MF-02.1 – MF-02.3.

| Area | Inventory | Tests |
| --- | --- | --- |
| Meeting Information window: Title, Meeting Venue and its three options, Location, All day, From and To (date + time), Host, Participants + Add | MF-01 – MF-11, MF-02.1 – MF-02.3 | `meetings-form.spec.ts`, `meetings-form-rules.test.ts` |
| Footer: Add more details, Cancel, Save; body scroll | MF-12 – MF-15 | `meetings-form.spec.ts` |
| Full form (Add more details, Edit): metadata layout order, values carried over | Meeting form fields vs metadata | `meetings-form.spec.ts` |

Provisional rules: From and To are required, To before From blocks Save with the shared
"Please enter a valid To." under To; a new window starts at the next full hour with To one
hour later and Host the signed-in user; All day hides the time entries and stores the day at
UTC midnight; no provider choice (Online adds no field), Location is always shown;
Participants Add opens the existing record picker for Contacts or Leads, at most 50, rows can
be removed, no invitation is sent; Reminder and Participants Reminder are selects (At start,
5/10/15/30 minutes, 1/2 hours, 1/2 days before). A new meeting reminds its host 15 minutes
before and offers a second reminder. The host's reminder arrives as an in-app
notification at its time; an email reminder says that no email was sent while no mail account is
connected. Participants Reminder reaches
participants who are members in the app; contacts and leads are reached by email only. Repeat is set on create and makes the
next occurrences as records; edit and delete ask "only this one" or "this and the later ones".
Save opens the record,
Cancel creates nothing. The record's Participants Add opens the same picker and writes the
list. Provider and the audit, check-in and tag fields are not drawn.

Closing QA walked the Meeting Information window, Add more details, participant
picker, Save, Edit and To-before-From validation; the All day control was
inspected while its storage rule remains provisional. The quick window
shows Title, Meeting Venue, Location, All day, From, To, Host and Participants
in that order; saving a selected participant displays it on the detail card.
**Open finding:** the reference quick window is clipped at the viewport top
with a fixed footer, and Add more details keeps that window open and scrolls
to the lower fields. The app centers the whole quick window lower and opens a
separate full-page form after Add more details. This is a visible container
and navigation mismatch; the provisional field-order rule does not cover it.

### Tasks and Calls forms — done; QA MEP-940 (MEP-502, MEP-698, MEP-510, MEP-729)

Task Create/Edit, Subject validation, Who/What selectors, Reminder and Repeat,
Save and record navigation were walked; the Task form's single-column field
order and measured layout match the saved capture. Call Create/Edit, Inbound,
Missed and completed recording modes, scheduled Save, Reschedule, Mark as
Completed with required duration, and Cancel Call were walked.

**Call findings (fixed in MEP-952):** Create Call now offers “Save and Create
Follow-up Task” (provisional: the reference action was never invoked; the app
saves the call, then opens Create Task prefilled with Who/What and Subject
`Follow-up: <subject>`), and Call Start Time shows `DD.MM.YYYY` with a time
field. The boxed Call field layout and section
order otherwise follow the Call-specific capture.

### Activities in parent modules — done; QA MEP-940 (MEP-500, MEP-524, MEP-501, MEP-478, MEP-519, MEP-518, MEP-525)

Leads, Contacts, Accounts and Deals record details show Open and Closed
Activities with Tasks, Meetings and Calls in the observed column order; linked
open/completed Tasks land in the corresponding card, and empty states render.
The Leads list Activities filter sends the selected predicate to the list and
count requests; Apply showed a lead with a completed Task and excluded a lead
without activities, and Clear restored the list. Deals Next Action selected
the earlier of two open Tasks. A UI flow created and edited a Task linked to a
Lead, closed it, and found it in that Lead's Closed Activities card. Deleting
a parent lead removes its linked Task from the list and its detail route. The
four parent lists and details passed the targeted regression tour.

**Open flow finding:** the Open Activities card's “Add New” button on a Lead
is still marked `data-later-module="M5"` and `aria-disabled="true"`. The
required parent-detail → new Task/Meeting/Call flow cannot start. Contact
business-card and detail Phone “Call” controls also retain M5 markers and
remain inert even though Module 5 is live. Direct module Create routes work.


### Notes in Timeline History — MEP-580

| Inventory | Behaviour | Status |
| --- | --- | --- |
| 80 | "Note added" event per note, merged chronologically with other history events; Modules filter "Notes" keeps only note events | Done |
| 81 | Long note body clamped with Show More / Show Less (inline) | Done |
| 108 | "Add Note" + down indicator under a note event | Interim: non-interactive label (behaviour unobserved) — gate list |

Open question: note edit/delete produce no separate Timeline event; a deleted note's event disappears. History reads the v9 event stream and applies Modules, Users, Time and supported Sources through its codec (MEP-875). Transitional Notes and Attachments projections are reconciled by subject ID and filtered locally until their server producers are available. Automation-only source selections show no logs.


### Attachments card on record detail — MEP-600

| Inventory | Behaviour | Tests |
| --- | --- | --- |
| AT-01 | Attachments entry in the Related List rail scrolls the card (`related-list-attachments`) into view on Leads, Contacts, Accounts and Deals | `record-attachments.spec.ts` |
| AT-02 – AT-06 | Attach button opens the source menu (Upload File, Documents, Other Cloud Drives, Link (URL)); chevron flips while open | `attachments-card.test.tsx`; `record-attachments.spec.ts` |
| AT-07 – AT-09 | Attach From Link dialog attaches an http(s) URL; invalid URL keeps the dialog open | `attach-link-dialog.test.tsx`; `record-attachments.spec.ts` |
| AT-10 – AT-21 | Other Cloud Drives dialog shows the disconnected state only; no provider is connected | `cloud-drives-dialog.test.tsx` |
| AT-22 | Notes paperclip stays with the Notes card (not part of this issue) | — |

Provisional rules: record selection budget 10 files / 100 MB combined, checked in the browser
before any upload (toast "You can attach up to 10 files with a total size of 100 MB at a time.");
files upload one by one under one `X-Upload-Batch`; 413 / 415 show "File size exceeds the limit."
/ "This file type is not supported." in the row; download is a browser download through an
authenticated request; delete asks for confirmation and is permanent; Timeline History shows
"Attachment added: <name>" (from the stored row) and "Attachment deleted: <name>" (kept only for
the browser session, attributed to "You", because a deleted row leaves no record); Documents
attaches a copy of the current version (M9); Leads card sits after Closed Activities (order 3, as on the other modules).

### Module 5 gate

Closing QA ran on `origin/main` at `33b4df67` (2026-10-20). QA 1/2
(MEP-939) walked Meetings/Calls lists, the list activity ribbon and both
record details against saved captures: one material date-format finding was
sent to MEP-947; the selection-bar inset and Calls title-suffix typography
were below the Module 2+ visual threshold. QA 2/2 (MEP-940) walked Tasks,
the three form families and the parent-module activity links against saved
captures. The primary Activities tour passed 157 e2e tests with one skipped;
the measured form visual tour passed seven tests, and the focused local
browser walk confirmed the disabled parent action and inert Contact call
action. Focused browser flows also passed the linked Task lifecycle, Leads
Activities filter result and nearest Deal Next Action. Across 15 walked
list/form/detail routes, 105 visible M8-and-later controls were clicked with
no navigation, dialog or menu change. QA 1/2 reported 63 passing e2e tests
on its earlier main snapshot.

**Gate result:** the module is implemented; the closing-QA gaps were fixed
and merged into `main`. The gate is ready for board review. No reference
record was changed during this QA; only saved captures were inspected.

**Provisional rules and open questions (not defects):**

- Task completion/Close Task, reminder and Repeat persistence; Meeting
  participant cap of 50 with no invitation email; Meeting full-form field
  order, From/To ordering validation and All day UTC-midnight storage.
- Call recording modes (Inbound, Missed and Completed), Reschedule through
  Edit, Mark as Completed and Cancel Call, and conditional duration validation.
- Parent deletion cascades to linked activities; open/closed classification,
  Activities filter predicates and nearest-open-activity Next Action.
- The populated opaque Participants array and participant Add in record
  detail remain under the MEP-517 observation limit. Deal Summary currency
  and amount format remains an open question from QA 1/2. Reference Call
  Edit layout and save effects were not safely observable.
- Code-review MEP-941 finding 4 — deleting one of two parents removes the
  activity (cascade kept per `activities-flows.md`).

**Out of scope for this gate:** reference-side writes, imports/exports and
Notes/Attachments/CSV workflows, email/calendar/invitations, and hover-only
behaviour without a saved capture. Drawn M8-and-later controls are expected
to stay inert.

**Closing-QA fixes (merged):**

- MEP-947 — Meetings, Calls and Tasks record detail dates use the list format
  `dd.MM.yyyy` (closing-QA gap 1).
- MEP-950 — parent Open Activities “Add New” and Contact phone “Call” work
  (closing-QA gap 2).
- MEP-951 — Meeting Information modal position is corrected and “Add more
  details” stays inside the modal (closing-QA gap 3).
- MEP-952 — Call Create offers “Save and Create Follow-up Task” (provisional
  interim rule) and Call Start Time uses `DD.MM.YYYY` (closing-QA gap 4).
- MEP-948 — Call detail More → Edit opens Edit (code review MEP-941).
- MEP-971 — Calls form Missed + Completed duration rule is aligned with the
  service (code review MEP-942).
- MEP-972 — parent activity cards load all pages, with corrected panel rows
  and open/closed time boundary (code review MEP-942).

## Module 6 — CSV import and export

Sources: `research/specs/csv-import-export.md` (CSV-01 – CSV-32), ADR 0005 §3. Entry points were
captured on the four module lists; the wizard, export dialog and history screens were not
observable in the reference and follow public documentation (interim rules T4 – T7).

| Area | Inventory | Tests |
| --- | --- | --- |
| List entry points | CSV-02, CSV-04, CSV-05 (Create chevron "Import <Module>", Actions "Export <Module>" on Leads, Contacts, Accounts, Deals; Tasks, Meetings and Calls keep `laterModule` M6) | `csv-import-export.spec.ts`, `list-config.test.ts` |
| Import wizard | CSV-06 – CSV-19 (route `tab/<module>/import`; mapping step replaces the earlier placeholder; default match field is the first non-`id` unique field) | `csv-import-export.spec.ts`, `import-wizard.test.tsx`, `mapping-step.test.tsx` |
| Files and columns | XLSX with a choice of sheet, VCF, format of date and number columns, new fields with a type, automation on or off, skipped and failed rows as XLSX (ADR 0005, amendment of 2026-12-24) | `file-kinds.test.ts`, `xlsx-read.test.ts`, `vcf-read.test.ts`, `column-format.test.ts`, `import-wizard.test.tsx` |
| Import summary and history | CSV-27 – CSV-30 (Settings › Data Administration › Import History, Undo removes added records only) | `csv-import-export.spec.ts`, `history.test.tsx` |
| Export | CSV-21 – CSV-26 (view scope, all/choose/exclude fields, selected records up to 500, completion toast with Download and View export history) | `csv-import-export.spec.ts`, `export-dialog.test.tsx`, `toast.test.tsx` |
| Export history | CSV-31, CSV-32 (Settings › Data Administration › Export History) | `history.test.tsx`, `transfer-screens.test.tsx`, `postgres-store.int.test.ts` |

Open differences for the module gate: in-process, synchronous transfer without recovery
(decision 1); CSV, XLSX and, for Leads and Contacts, VCF; no XLS, ZIP or password protection
(decision 3); import history, export files and Undo are stored for 7 days, the lines of the export
history for 180 days (guess); all survive a restart, a job that
was cut off is shown as failed (decision 6, ADR 0020);
export reads at run and download time, best effort under concurrent writes, text cells starting
with `=`, `+`, `-`, `@`, tab or CR get a leading `'` (decision 7); no separate export profile
permission (decision 8); Notify Email is disabled because the system has no sender of its own, a
layout is not asked for while every module has one, and follow-up tasks of an assignment rule
do not exist (decision 9); there is no criteria builder: scope is a custom view.
Interim rules: Retry in Export History reopens the export dialog with the same module, view or
selection and fields; an export starts from that page as well, after choosing a module; Undo is offered for every job that
is not already undone and the server re-checks the delete permission; its confirmation counts the other records that would go with the imported ones; selection export is
disabled above 500 rows with the limit written in the menu label.

### Module 6 real-data fixes (CSV exports of the reference CRM)

Found by importing CSV exports of the reference CRM (Turkish interface) into the wizard. The
wizard step order (Upload File, Record Handling, Field Mapping) already matches the documented
flow in `csv-import-export.spec.ts` (file intake, record handling, mapping, submission, history)
and is unchanged; `import-wizard.test.tsx` pins it.

- **Repeated header names:** accepted. The second and later copies become "<name> (2)", "<name> (3)"
  and stay unmapped by Auto Mapping. CSV error codes now reach the UI (the wire decoder used to turn
  them into the generic message), so a rejected file shows its specific reason.
- **Auto Mapping:** matches API name, English label and the Turkish label of our own catalogue
  (plus the reference wording "Faturalama Adresi"), ignoring case, spacing, punctuation and
  diacritics. Ambiguous or unknown headers stay unmapped. Server preview and the Auto Mapping button
  share `packages/core/src/transfer/mapping.ts`.
- **Values that do not fit:** picklists match case-, space-, punctuation- and diacritic-insensitively
  on the stored value or display label (no Turkish option labels exist in the catalogue yet). A
  value that still does not fit an optional, non-lookup field is left empty and the row is imported
  with a per-row warning (`value_cleared`, shown in the summary and in History details). Required
  fields, the matching field and lookup/owner failures still skip the row. Lookups try the id
  first, then the record name. Boolean cells also accept yes/no and evet/hayır.
- **History counts:** the job stores created, updated, skipped, errors and warnings. Every row is
  counted once: the summary, History and details show Skipped (duplicates, existing records) and
  Failed separately, never both for the same row. Warnings are listed alongside.
- **Export:** owner and lookup columns carry the display name, followed by a "<Field> Id" column with
  the id. Headers use the interface language ("Kayıt Id" for the record id in Turkish). Auto Mapping
  prefers the name column of a reference field over its id column (the id is used only when no name
  column exists; dotted `.id` columns are always excluded), and picklist columns carry the option's display label (Deals Stage carries its stored key), so an exported file can be
  imported again.
- **Second real-data round:** an unresolved owner becomes the importing user (new records only) with
  an `owner_defaulted` warning; a lookup that is not found or ambiguous (for example a deal's
  contact) is left empty with a warning unless the field is required. Contact names match on full
  name, with or without a salutation (Mr., Ms., Bay, Bayan, ...), ignoring case, diacritics and
  spacing. State / province fields (billing, shipping, mailing, other, lead) accept free text. Created Time
  and Modified Time can be mapped; ISO 8601 (space or T separator, optional zone),
  `DD/MM/YYYY HH:mm` and `DD.MM.YYYY HH:mm` are converted to UTC; zone-free values are
  read in the importing user's time zone. They are kept as the record's timestamps; an invalid value is cleared with a
  warning. Created By and Modified By stay system-managed and cannot be mapped.
- **Third CSV round:** composite billing/shipping/mailing/other and lead address headers accept
  Turkish source wording, including `Açık Adres`, `Eyalet / İl` and `Ülke / Bölge`.
  Employee count, ticker, industry-code and source-time aliases work in either interface language.
  Dotted `.id` columns never auto-map, including a lone dotted id column. Owner fallback uses
  its own message under the generic Warnings heading. Stage imports retain exact stored values;
  expanded decision-maker labels resolve to the same key and exports preserve that key. Closed
  Lost and Closed Lost to Competition remain distinct. Composite export headers, dialog module
  labels, dated filenames and import tab titles follow the interface language. Synthetic tests
  cover the mappings and stored values; customer data is never a fixture.
- **Fourth CSV round:** date-time values (every import module, including Created Time and
  Modified Time) accept ISO 8601 with `Z` or an offset (taken as given) and zone-free
  `YYYY-MM-DD HH:mm(:ss)` / `T` variants, `DD/MM/YYYY` and `DD.MM.YYYY` (read as wall-clock time in the
  importing user's zone). That is the personal time zone, else the organization's (default
  `Europe/Istanbul`); DST is resolved per date. This replaces the earlier UTC reading of zone-free
  Created/Modified Time. Tasks, Meetings and Calls auto-map the contact column (`İrtibat Adı`, Who_Id)
  and the related-to column (`İlgilisi`, What_Id); both resolve by id first, then by name (contacts
  salutation-insensitive, related records across the target modules, narrowed by the related account
  when contact names repeat); not found, ambiguous or unreadable gives a warning and an empty cell.
  Dotted `.id` columns stay unmapped, and an all-timestamp column is not mapped onto a picklist.
  The summary heading reads "Import completed with warnings" / "İçe aktarma tamamlandı (uyarılarla)"
  when no row failed but warnings exist (history badge and notification subject follow). Warning and
  error lists page 50 at a time with Show more / Show all, and "Download warnings and errors (CSV)"
  (row, type, field, reason only; also in the history details dialog). Solutions and Cases are
  importable with the same wizard, mapping, history and undo. The Create chevron opens on the first
  press even while another toolbar menu is open (`SplitButton`).
- **Language:** wizard, export dialog, history, toasts, errors and the list "Import/Export <Module>"
  items come from `records.transfer.*` in the EN and TR catalogues.
- **Export toast:** stays until dismissed; Download fetches the file and saves it through a
  temporary link instead of a plain navigation.

## Module 7 — Campaigns

### Campaigns list

Implemented; closing QA findings fixed in MEP-976 (pass).

| Inventory | Implementation | Verification |
| --- | --- | --- |
| SH-18 | Registered in registry.ts after Calls; shell entry and create-records row live | `registry.test.ts`, `shell.test.tsx`, `campaigns-list.spec.ts` |
| CL-01, CL-02, CL-02.1 – CL-02.8 | Single All Campaigns tab; view menu with four service views, Dropdown toggle, New / Manage Custom View (M11, inert) | `campaigns-list.spec.ts` |
| CL-03 – CL-11, CL-40 | Filter, Sort, presentation icons and refresh as in Accounts | `campaigns-list.spec.ts` |
| CL-12, CL-13 | Create Campaign opens the create route; arrow opens the Import Campaigns menu (Accounts pattern, pass) | `campaigns-list.spec.ts` |
| CL-14, CL-14.1 – CL-14.9 | Nine Actions rows in reference order, no Deduplicate; Manage Tags opens the tags page, Export Campaigns opens the CSV export, Print View submenu opens (pass); Sheet view `laterModule` P3 | `campaigns-list.spec.ts` |
| CL-15 – CL-31 | Filter panel groups from the module definition; Expected Response / Numbers sent filter as number fields (pass) | `list-filters.test.ts`, `campaigns-list.spec.ts` |
| CL-32 – CL-39 | View Settings `laterModule` M11; alphabet picker; empty text and Total Records 0 | `campaigns-list.spec.ts` |

Provisional rules: the populated table body is the Accounts table (not observed in the reference).

Closing QA 1/2 inventory result (MEP-852):

| Inventory | Result | Evidence and limit |
| --- | --- | --- |
| SH-18, CL-01, CL-02.1–CL-02.5 | Pass | Campaigns route and the four system views open; list and view-menu screenshots were compared with `m7-list-base` and `m7-list-views`. |
| CL-02.6 | Defect | The dropdown choice closes without changing the view strip. The menu is also narrow enough to wrap its label to two lines, while `m7-list-views` shows one line. |
| CL-02.7–CL-02.8 | Pass | M11 entries remain inert. |
| CL-03–CL-05, CL-12, CL-15–CL-16, CL-21–CL-29, CL-31, CL-33–CL-40 | Pass for visible inventory and sampled behavior | Create route, sort, filter panel, Campaign Name/Status filters, alphabet, columns, empty text and total use the shared list flow. The reference has no populated Campaigns row. CL-32 is correctly inert as M11. |
| CL-06–CL-11 | Pass for CL-06–CL-10 | The five alternate presentations open; the overflow arrow (CL-11) stays disabled because its contents are unknown. |
| CL-13 | Defect | The Create Campaign split arrow carries an inert M6 marker. Its reference menu contents were blocked by the capture guard, so only the M7 functionality threshold can be assessed. |
| CL-14.1–CL-14.3, CL-14.5 | Pass for menu inventory and sampled behavior | Actions rows appear in reference order; the shared mass-update selection dialog and Drafts route are wired. |
| CL-14.4, CL-14.7 | Pass | Manage Tags and Export Campaigns work. |
| CL-14.6, CL-14.8 | Pass | M11/P3 actions stay inert. |
| CL-14.9 | Pass | Print View opens its submenu. |
| CL-17–CL-20, CL-30 | Defect | Four system filters and Expected Response are visibly disabled; the reference paints checkbox controls and the inventory assigns them to M7. Their reference criteria were not operated. |
| Populated selection strip | Defect | Selection, Mass Update and Tags work, but row Notes still carries an inert M6 marker. The populated strip itself has no reference Campaigns screenshot. |

### Campaigns create / edit form

Implemented; closing QA 2/2 exercised the create and edit flows on 2026-10-19
(MEP-853). One visible layout defect remains: the footer controls sit directly
below Description and leave a large blank area underneath, while the reference
form keeps that footer at the bottom edge of the form viewport.

| Inventory | Implementation | Verification |
| --- | --- | --- |
| CF-01 | Edit Page Layout beside the form title (opens the settings of the module) | `campaigns-form.spec.ts` |
| CF-02–CF-04 | Cancel, Save and New, Save in the title strip's right group | `campaigns-form.spec.ts` |
| CF-05, CF-06 | Campaign Owner field on the session owner and in initial focus, with the Select User dialog behind its lookup icon | `campaigns-form.spec.ts` |
| CF-07 | Campaign Name input with its required marker | `campaigns-form.spec.ts` |
| CF-08 | Start Date on shared masked date entry (DD.MM.YYYY) | `campaigns-form.spec.ts` |
| CF-09, CF-09.1, CF-10 | Expected Revenue with home-currency prefix and information icon | `campaigns-form.spec.ts`, `campaigns-form-rules.test.ts` |
| CF-11, CF-11.1, CF-12 | Actual Cost with home-currency prefix and information icon | `campaigns-form.spec.ts`, `campaigns-form-rules.test.ts` |
| CF-13 | Numbers sent integer entry | `campaigns-form.spec.ts` |
| CF-14, CF-14.1–CF-14.8 | Type select popup with search input, required marker, and options in metadata order | `campaigns-form.spec.ts`, `campaigns-form-rules.test.ts` |
| CF-15, CF-15.1–CF-15.5 | Status select popup with five options and no search box | `campaigns-form.spec.ts`, `campaigns-form-rules.test.ts` |
| CF-16 | End Date on shared masked date entry (DD.MM.YYYY) | `campaigns-form.spec.ts` |
| CF-17, CF-17.1, CF-18 | Budgeted Cost with home-currency prefix and information icon | `campaigns-form.spec.ts`, `campaigns-form-rules.test.ts` |
| CF-19 | Expected Response integer entry | `campaigns-form.spec.ts` |
| CF-20, CF-21 | Description multiline editor with its lower-right resize grip | `campaigns-form.spec.ts` |
| CF-22, CF-23 | Form footer: Create Form Views label with Standard View and Create a custom form page (the custom page opens a new form design; Standard View lists the views of the form) | `campaigns-form.spec.ts` |
| CF-24 | Client Script tab on the page's right edge (opens the settings of the module) | `campaigns-form.spec.ts` |
| — | Parent Campaign omitted from the form layout | `campaigns-form.spec.ts`, `campaigns-form-rules.test.ts` |

Provisional rules (behaviour not observed in reference):
- Edit form reuses the create form layout populated with saved record values (Accounts edit behaviour).
- Required field error copy and post-save navigation follow Accounts behaviour.
- No ordering constraint between Start Date and End Date.
- Currency and integer field validation follows shared field behaviour.

Later-module controls: none.

### Campaigns record detail

- GK-1 header (Campaign Name title, arrows, Edit, More Options): implemented by provisional rule; closing QA 1/2 passed local route and action checks (MEP-852).
- GK-2 Overview (layout sections, inline edit): implemented by provisional rule; closing QA 1/2 passed local section and edit checks (MEP-852).
- GK-3 Timeline (Accounts Timeline): implemented by provisional rule; closing QA 1/2 passed local tab and filter checks (MEP-852).
- GK-4 related-list rail (metadata order, card bodies empty): implemented by provisional rule; closing QA 1/2 passed local rail-order checks (MEP-852).
- GK-5 Leads and Contacts cards (campaign membership, Member Status, Email, Phone): implemented by provisional rule; closing QA 2/2 verified populated cards and their left-to-right headings (MEP-853).
- GK-6 Deals card (Campaign Source matching deals, Accounts Deals card behaviour): implemented by provisional rule; closing QA 2/2 verified the populated card and record navigation (MEP-853).
- GK-7 Child Campaigns card (Parent Campaign matching campaigns, standard columns): implemented by provisional rule; closing QA 2/2 verified the populated card (MEP-853).
- GK-8 Notes, Attachments, open/closed activities, Checklists (Accounts counterparts and laterModule), Connected Records (live): implemented by provisional rule; closing QA 2/2 verified the Notes flow and related-card order (MEP-853).

Closing QA 2/2 found that the populated Leads/Contacts cards still render the
phone Call action with `data-later-module="M5"`; clicking it opens no call flow.
The detail also retains M5/M6 later-module markers on activity and attachment
rail/actions. These controls cross the M7 functionality threshold and need a
gate decision or correction. M10/M11/P3 controls did not navigate when clicked.
GK-1–GK-4 remain provisional: the reference had no campaign detail record or
image, so closing QA 1/2 used our Accounts detail and the CD metadata inventory
as the comparison baseline.

### Campaigns links in earlier modules

Leads Campaigns (CX-18) and Contacts Campaigns (CX-318) appear as the second
system filter in their respective list panels. The provisional criterion limits
(CX-207: up to five campaigns; CX-209: Member Status) remain open questions
because the reference filter was not operated. Closing QA 2/2 tested the local
select, Apply, and Clear flows (MEP-853): the selected campaign returns two
Leads and one Contact; Clear restores the full lists. After Apply, both filter
panels scroll horizontally and clip the left edge of their section headings
and checkboxes, a visible defect.

Closing QA 1/2 (MEP-852) exercised both earlier-module links:

| Inventory | Result | Evidence and limit |
| --- | --- | --- |
| CX-125, CX-148–CX-149, CX-425, CX-450, CX-486 | Defect in empty-card layout | Leads and Contacts rail entries, plus icons, card headings and Add Campaigns actions work. Empty text is centered in our card; `m7-campaign-links-lead-card` and `m7-campaign-links-contact-card` place it at the left content margin. |
| CX-200–CX-205 | Pass under provisional rule | Local Lead/Contact membership add, Member Status edit, remove and multi-record selection work. The reference populated card and picker were not observed. |
| CX-14.10, CX-314.9 | Pass | Two selected Leads and two selected Contacts can be added from list Actions; the campaign cards then show the members. |
| CX-211, DF-23–DF-24, DL-66 | Pass under provisional lookup rule | Deal form lookup, saved detail link, empty value and Campaign Source field filtering pass e2e. Picker chrome and detail values were not observed in the reference. |

### Module 7 gate

Closing QA 2/2 (MEP-853): all nine prerequisite Campaigns branches were present
on `origin/main` at `4301d431` (2026-10-19 02:31:45 +0300). The create/edit form,
related cards, and Leads/Contacts Campaigns filters were exercised against the
local app. The form footer placement, M5/M6 inert controls on the Campaigns
detail, and the horizontally clipped Campaigns filter panels remain defects
for the CTO gate. The detail layout, Add to Campaigns picker, member-status
choices, populated membership columns/actions, Campaign Source lookup, and form
validation/edit behaviour remain provisional where the reference could not be
observed.
Existing/Create New bulk membership, Campaign type/status and Service status
filter criteria, Lead-conversion membership transfer, and a Deals Campaigns
card are outside this half of the gate. Closing QA 1/2 (MEP-852) is tracked
separately.

Closing QA 1/2 result (MEP-852, `origin/main` `715835b3`): the Campaigns list,
upper detail and earlier-module links were exercised in the local app at the
reference capture's 1470×835 CSS viewport and 2× screenshot scale. The list
and view/Actions menus were compared with `m7-list-base`, `m7-list-views` and
`m7-list-actions`; the empty Leads/Contacts cards were compared with their CX
captures. The gate is **not clean**: the CL-02.6 menu, CL-13 split
arrow, CL-14.4/CL-14.7/CL-14.9 Actions entries, CL-17–CL-20 and
CL-30 filters, populated selection-strip M6 controls, and both empty-card text
positions need correction or a CTO gate decision. No correction task was opened
from this QA slice. The Campaigns detail and CX-200–CX-205 picker/member behavior
remain provisional; no reference record or dialog was created to resolve them.
The excluded CX-206/CX-208/CX-210 and Lead-conversion membership transfer stay
outside this gate slice, and Deals has no Campaigns related list in metadata.
Regression checks covered Leads, Contacts and Deals list/detail routes, the
single-record Account Name lookup, and meeting participant selection. The
campaign create/save/detail route and the Deal Campaign Source link/filter flow
also passed local e2e checks.

Recheck on `origin/main` `f89760ab` (2026-10-21 04:07 +0300), merged into the
QA branch: 73 targeted Campaigns/Leads/Deals/Activities e2e tests and 36
Leads/Contacts/Deals list regression tests passed. Six additional Campaigns
detail/link probes passed without suppressing HTTP 400 browser errors; this
confirms those six flows, not every record page. Two focused Campaigns-detail
probes passed: Open Activities **Add New** opens the Task create form, and a
member **Call** action opens the Call create form. The earlier QA 2/2 finding
about these M5 controls is resolved on this revision. The list-control and
empty Campaigns-card layout findings above remain open; this main merge did
not change their presentation or handlers. No reference Campaigns detail
record became available, so its layout and member interactions remain
provisional.

## Module 6 · Print page (MEP-871, interim rule)

The reference print page could not be captured (capture protection, MEP-793), so the layout is
our own and is an **interim rule** listed as an open question at the Module 6 gate.

| Item | Status |
| --- | --- |
| Record Print Preview (PS-03) — every module: More Options → Print Preview opens `.../tab/<module>/<recordId>/print` in the same tab | Done (interim layout: title + module, Print, Close; sections in detail order, label–value in two columns) |
| List Print Default view (PS-17/18) — every module (Deals: from its table); without a submenu Print View opens the page directly: Actions → Print View → Print Default view opens `.../tab/<module>/print?viewId=` with the current view's records (current filter and sort, one page) as a table | Done (interim layout) |
| Deals list Print View | Done from the table; the board has no such row |
| Print preview of quotes, sales orders, purchase orders and invoices | Done with inventory templates (ADR 0048): choice of template, PDF from the server, sending it as an attachment |
| Print Using Canvas (PS-19), Print Mailing Labels | Unchanged (later-module placeholders) |

Interim rule details: Print calls `window.print()`, Close goes back, `@media print` hides the
buttons and everything outside the print page.

## Module 8 — Cases and Solutions

Defect dispositions below were reconciled from issue decisions and merged code
on `main` at `921f5e07` (MEP-1009); no new capture or runtime QA was performed.

### Cases list

Closing QA 1/2 (MEP-901) compared the running list, view menu, Actions menu,
filter panel and populated table with the saved empty-list captures. The
populated table follows the approved provisional Campaigns pattern; the
reference account had no Cases rows.

| Inventory | Closing QA result | Verification |
| --- | --- | --- |
| KL-01, KL-02, KL-02.1–KL-02.9, KL-40 | Passed: All Cases tab, eight system views in reference order, active check mark and refresh control | Browser walkthrough; `cases-list.spec.ts` |
| KL-02.10–KL-02.12 | **Closed by MEP-936:** custom-view menu width corrected; Dropdown stays on one line. M11 controls remain inert | `99392b65`; `view-tab-strip.tsx`; `cases-list.spec.ts` |
| KL-03–KL-12 | Toolbar order and four visible columns passed; Filter, Sort, Refresh and Create route worked. Alternate presentation modes were not established by the empty reference list | Browser walkthrough; `cases-list.spec.ts` |
| KL-13 | **Open / gate-accepted question:** Create chevron remains M6 and inert; its reference menu contents were not observable. Explicitly excluded from MEP-933/MEP-936; not closed by those fixes | `module-list-screen.tsx` (`moreLaterModule`); MEP-1005 |
| KL-14, KL-14.1–KL-14.11 | **Closed:** Manage Tags by MEP-974/MEP-933; Export by MEP-968; Drafts route and Print View submenu / Print Default view by MEP-936. **Open:** Print Using Canvas remains M6 | `list-config.ts`; `module-list-screen.tsx`; `print-modules.ts`; `cases-list.spec.ts`; `inventory-manage-tags.spec.ts` |
| KL-15–KL-31, KL-35, KL-38–KL-39 | Passed: system/field filter sections, alphabet picker, filter-produced empty state and Total Records 0 | Browser walkthrough; `cases-list.spec.ts` |
| KL-32–KL-37 | Passed: M11 View Settings inert; Case Number, Subject, Status and Priority headings; populated columns provisional | Browser walkthrough; `cases-list.spec.ts` |
| KL-41–KL-56 | Cases/Solutions routes rendered; Solutions and Cases are ungrouped top-level rail rows (reference order Solutions, Cases) below the Sales/Activities groups, Campaigns stays under Sales; each module row has its own glyph (interim Lucide choice, reference glyph inventory pending spec); hover look unmeasured (open question); later phase entries remain placeholders | Browser walkthrough; `shell.test.tsx` |
| Populated selection bar | Passed: one selected row shows Clear, Send Email, Tags and Mass Update; no reference row or selection bar could be observed | Browser walkthrough; provisional |

**Open / follow-up:** Filter By Related Modules works for every relation the records hold, in
every module, from one definition (`packages/core/src/records/related-module-filters.ts`).
Rows without such a relation (connected records, product relations, orders) stay disabled.
Quotes and Invoices were not observed; their rows are an interim choice.
Emails stays M10. The saved reference list is empty, so populated row,
selection-bar and paging design remain provisional.

### Cases record detail

The reference account had no Cases record, so the entire detail layout remains
provisional. Closing QA compared it with the running Accounts detail pattern.

| Inventory | Closing QA result | Verification |
| --- | --- | --- |
| GK-1 | Passed: list and direct record routes open the detail | Browser create/list walkthrough; `cases-detail.spec.ts` |
| GK-2 | Passed: Subject heading, navigation arrows, Edit and More Options | Browser walkthrough; `cases-detail.spec.ts` |
| GK-3 | Passed: Overview sections and locked Case Number; Edit saves and updates the list | Browser create/edit walkthrough; `cases-detail.spec.ts`, `cases-form.spec.ts` |
| GK-4 | Passed: Timeline opens and shows history/filter controls | Browser walkthrough; `cases-detail.spec.ts` |
| GK-5 | Passed: rail and six cards render in the provisional order | Browser walkthrough; `cases-detail.spec.ts` |

**Closed:** real Attachments cards and Attach for Cases/Solutions by MEP-973
(`c8494314`); Notes rail selection and Add composer by MEP-994 (`5e9a98b2`,
merged through MEP-936). Cases activity bodies use the existing live parent
activity flow. Column View, Expand and Customize of the activity cards work on
every module that has them, with the choice kept per person. M11/M10 detail placeholders remain inert.
Evidence: both modules' related-list definitions, `notes-card-body.tsx`,
`parent-activity-cards.tsx` and `cases-detail.spec.ts`.

### Solutions record detail

- GK-1 route and page (accessible from list, search and direct URL; not-found handling): implemented by provisional rule; QA pending (MEP-863).
- GK-2 header (Solution Title title, previous / next arrows, Edit, More Options; solution-specific actions omitted): implemented by provisional rule; QA pending (MEP-863).
- GK-3 Overview (sections and fields from layout, inline editing, read-only autonumber/comments): implemented by provisional rule; QA pending (MEP-863).
- GK-4 Timeline (Campaigns Timeline): implemented by provisional rule; QA pending (MEP-863).
- GK-5 related-list rail and cards (Connected Records, Notes, Attachments; metadata order): implemented by provisional rule; QA pending (MEP-863).

QA 2/2: GK-1–GK-5 passed on seeded local records. The reference account has no
Solutions records, so detail layout and edit behaviour remain provisional rather
than visually verified against a reference detail screen. No failed HTTP response
was observed while opening the local detail page.

### Solutions list

QA 2/2: SL-01–SL-29, SL-32–SL-39, SL-41–SL-53 and the observed view and Actions
menu rows were present. View selection, sort, a field filter, empty state and
Actions menu interactions passed. The local selection bar opened for one
selected row and cleared. The reference list is empty; the local
fixture contains records, and the empty state was reached with a field filter.
The local list was compared beside `m8-solutions-list-base`,
`m8-solutions-list-views` and `m8-solutions-list-actions`.

The disabled-filter finding from MEP-902 has the following disposition,
verified against the current `main` filter definitions and merged fixes:

| Inventory | Disposition | Verification |
| --- | --- | --- |
| SL-17–SL-21 | **Closed by MEP-955 / MEP-958:** five system-filter editors enabled; separated from MEP-933 | `d365278d`; `solutions/list-filters.ts`; `system-filter-editor.tsx`; `solutions-list.spec.ts` |
| SL-31 | **Closed by MEP-933:** Solution Number supports text operators and server-side autonumber matching; same fix for Case Number | `e4e59c5e` branch merged by `1803400e`; `inventory-selection-tags-filter.spec.ts` |
| SL-30 | **Open / board-deferred to P2:** Product Name has no editor and remains disabled with P2 marker until Products supports reference matching; tracked by MEP-982 | `solutions/list-filters.ts`; MEP-933 final scope decision |

**Closed:** SL-14.4 Manage Tags by MEP-974/MEP-933; selection-bar Tags for
every module (one shared rule: the module has a Tag field and the user may edit); SL-14.7 Export Solutions
and Export Cases by MEP-968 (`2ece36de`, merged by `8c1c455b`). Evidence:
both list configs, `inventory-manage-tags.spec.ts` and
`inventory-selection-tags-filter.spec.ts`.
**Open / gate-accepted question:** SL-13's Create chevron remains inert M6;
its reference menu contents were not observed, and MEP-933 explicitly excluded
it. Solutions Print View opens the print page directly.

### Solutions create / edit form

Implemented; QA pending (MEP-896).

| Inventory | Implementation | Verification |
| --- | --- | --- |
| SF-01 | Edit Page Layout beside the form title (opens the settings of the module) | `solutions-form.spec.ts` |
| SF-02–SF-04 | Cancel, Save and New, Save in the title strip's right group | `solutions-form.spec.ts` |
| SF-05, SF-06 | Solution Number locked input with lock icon badge; empty on create, populated and preserved on edit | `solutions-form.spec.ts`, `solutions-form-rules.test.ts`, `field-input.test.tsx` |
| SF-07 | Solution Title input with its required marker | `solutions-form.spec.ts`, `solutions-form-rules.test.ts` |
| SF-08, SF-08.1–SF-08.3 | Status picklist popup defaulting to Draft, three options (Draft, Reviewed, Duplicate) and no search box | `solutions-form.spec.ts`, `solutions-form-rules.test.ts` |
| SF-09, SF-10 | Solution Owner field on the session owner and in initial focus, with the Select User dialog behind its lookup icon | `solutions-form.spec.ts`, `solutions-form-rules.test.ts` |
| SF-11, SF-12 | Product Name lookup input and button (P2 `laterModule`, inert) | `solutions-form.spec.ts`, `solutions-form-rules.test.ts` |
| SF-13, SF-15 | Question multiline input with required marker and resize grip | `solutions-form.spec.ts`, `solutions-form-rules.test.ts` |
| SF-14, SF-16 | Answer multiline input with required marker and resize grip | `solutions-form.spec.ts`, `solutions-form-rules.test.ts` |
| SF-17, SF-18 | Form footer: Create Form Views label with Standard View and Create a custom form page (the custom page opens a new form design; Standard View lists the views of the form) | `solutions-form.spec.ts` |
| SF-19 | Client Script tab on the page's right edge (opens the settings of the module) | `solutions-form.spec.ts` |
| — | Published checkbox, Comments, No. of comments, Tag, Connected To, and system audit fields omitted from form layout; Add Comment is on the edit form only | `solutions-form.spec.ts`, `solutions-form-rules.test.ts` |

Provisional rules (behaviour not observed in reference):
- Edit form reuses the create form layout populated with saved record values (Accounts edit behaviour).
- Required field error copy and post-save navigation follow Accounts behaviour.
- Solution Number is generated by fixture service autonumber and stays read-only across create and edit.

Later-module controls: SF-11, SF-12 (P2 `laterModule`).

QA 2/2: SF-01–SF-19 and SF-08.1–SF-08.3 passed the functional walk, including
required-field errors, locked Solution Number, Status options, Save, Save and
New, Cancel and edit persistence. Visual comparison used `m8f-solutions-create`
and `m8f-solutions-status`.

**Closed by MEP-956** (separated from MEP-933): Solutions-specific form layout
extends the card to the page bottom, restores Question/Answer row spacing and
anchors the footer at the bottom right. Implementation `fdfee013` and geometry
regression `e0e74f0d` are on `main` through merge `7a60b0bf`. Evidence:
`form.css` scoped to `data-form-layout="solutions"`, Solutions form definition
and `solutions-form.spec.ts`. The implementation handoff records a remaining
9 px Question/Answer width difference, retained as an **open visual residual**;
exact pixel parity is not claimed.

Provisional: Edit reuses Create, required-field error wording and navigation
follow Accounts, and the Solution Number is generated locally. The reference
account has no record with which to observe these behaviours.


### Cases form

Closing QA 1/2 compared the running Create form with the saved top, lower,
picklist and lookup captures. Edit reuses Create by provisional rule.

| Inventory | Closing QA result | Verification |
| --- | --- | --- |
| KF-01–KF-04 | Passed: heading actions; Save, Save and New and Cancel work; Edit Page Layout opens the layouts of cases | Browser walkthrough; `cases-form.spec.ts` |
| KF-05–KF-08 | Passed: Case Number blank and locked on Create, filled and locked on Edit; P2 Product controls inert and picker omitted | Browser walkthrough; `cases-form.spec.ts` |
| KF-09–KF-19 | Passed: fields in captured left/right order; Contact, Account and Deal lookups available | Browser walkthrough; `cases-form.spec.ts` |
| KF-20–KF-22 and choices | Passed: Status, Origin and Priority choices in captured order except provisional leading `-None-` in Status | Browser walkthrough; `cases-form.spec.ts` |
| KF-23–KF-28, KF-31, KF-33–KF-34 | Passed: required Subject error, Case Origin error, multiline fields and Solution text field | Browser walkthrough; `cases-form.spec.ts` |
| KF-29–KF-30, KF-32 | Passed: lower footer and Client Script tab visible; the custom page and the script open their settings, Standard View lists the views of the form | Browser walkthrough; `cases-form.spec.ts` |

Email remains optional when Case Origin is Email by provisional rule. The
Create form's two-column layout and lower section visually match the captures
at the same viewport proportions; exact edit behaviour was not observed in the
reference account.

### Cases links in earlier modules

| ID | Closing QA result | Verification |
| --- | --- | --- |
| KX-01–KX-05 | Passed: Accounts rail and empty Cases card; New prefills Account Name, saved row appears and Subject opens detail | Browser walkthrough; `accounts-detail.spec.ts` |
| KX-06–KX-11 | Passed: Contacts rail and empty Cases card; New prefills Related To and Account Name, saved row opens detail | Browser walkthrough; `contacts-detail.spec.ts` |
| KX-12–KX-16 | Passed: Deals rail and empty Cases card; New prefills Deal Name and Account Name, saved row opens detail | Browser walkthrough; `deals-detail.spec.ts` |
| Provisional | Filled card columns Subject, Case Number, Status, Priority and Case Owner; New prefills parent lookups; Assign has no handler | Browser walkthrough; `related-cases-card-body.test.tsx` |

### Module 8 gate

Board accepted the gate in MEP-1005 (main `0d55db30`); Filter By Related Modules
Calls/Meetings/Notes/Tasks is tracked by MEP-1007 and MEP-1008, opened from
MEP-1006; Emails waits for Module 10.

Closing QA 1/2 (MEP-901): `origin/main` was `523636e4` (2026-10-20
04:48:03 +0300). Eleven required issues appeared as first-parent merge commits.
MEP-843 entered `main` through the MEP-861 and MEP-862 branch merges; its service
commit and merge commits are ancestors of `origin/main`, though no separate
first-parent MEP-843 line exists. The running Cases list, form, detail and
Accounts/Contacts/Deals card flows passed. Leads and Campaigns lists opened;
surrounding parent-detail cards remained present. The defects recorded at that
QA snapshot are reconciled above: MEP-936 closes the narrow view menu and Cases
Drafts / default print flow; MEP-973/MEP-974/MEP-933/MEP-994 close the delivered
attachment, tag and Notes actions. Remaining M5/M6 exceptions are listed
explicitly rather than treated as closed.

Closing QA 2/2 (MEP-902) originally found disabled filters, inert M6 actions and
the Create form layout/footer defects. MEP-933, MEP-955/MEP-958, MEP-956 and
MEP-968 close the implemented portions as mapped above; Product Name, Create
chevrons and the unimplemented print controls remain open/deferred. The
Solutions create → validation → save → detail → edit → list flow and Case
`Solution` text → detail flow passed locally. Across Cases and Solutions list,
create and detail screens, 133 visible `data-later-module` controls were
clicked without navigation or dialogs. Cases list/detail, Accounts and
Contacts lists, and the required Activities specs passed in the targeted
end-to-end run. Solutions detail and Edit are provisional because the reference
account has no Solutions records. These are historical QA results, not a new
browser/test run for this documentation update.

Provisional/open: populated Cases table and selection bar; complete Cases and
Solutions record details; Edit form equals Create; optional Email for Email
origin; populated parent-card columns and New prefills; Assign without a
handler; text-only Cases `Solution` field with no reciprocal Solutions card or
lookup. Exact visual and behaviour parity of these surfaces awaits reference
records, which cannot be created for research.

Outside this gate: Product and other Phase 2 links, M10 email, M11
customization and Phase 3 controls.

## Module 5 correction (MEP-950): parent Add New and Contact Call

- **Provisional (interim rule):** the Open Activities **Add New** control on Leads, Contacts,
  Accounts and Deals detail opens a menu of Task, Meeting and Call (the primary press opens
  Task). The reference menu rows were never observed. Each entry opens the module's create
  form with the parent pre-filled (Leads/Contacts → Who; Accounts/Deals → What; a Contact
  also fills its Account as What); Save returns to the parent detail.
- Contact business-card and detail Phone **Call** controls open the Call create form with the
  contact pre-filled (provisional; reference click never invoked). M8+ markers are untouched.
- Evidence: `parent-activities-cards.spec.ts` (Lead, Deal), `activity-add-new.test.ts`.

### Solutions/Cases CSV export (MEP-968)

- Implemented: list Actions > Export opens the shared dialog for Solutions/Cases;
  shared CSV service, field projection, view/selection scope, download and history.
- Interim parity rule: reference behavior was not observed (SL-14.7 / KL-14.9).
  Reuse the existing modules' dialog defaults and limits; see
  `research/specs/csv-import-export.md`. No new reference inspection performed.
- Import remains unavailable for both modules. Actual reference export behavior
  remains an open question; this implementation does not claim observed parity.


### Shared choice panels (MEP-980)

- Shared owner/search/type panels can exceed narrow triggers, with viewport collision
  handling and readable option labels. Owner rows retain avatar, selected check,
  name and email; default search placeholder is `Search Users`.
- Numeric regressions: `apps/web/e2e/choice-panels.spec.ts` (Tasks and Meetings,
  1470/900 px viewports, ±1 px search/row dimensions, clipping and viewport checks).
- Reference gaps remain: activity-specific open panel widths, narrow viewport
  wrapping, and owner secondary typography. Current activity values reuse the
  nearest measured record-form family; they are not certified activity parity.
- Inventory and evidence limits: `docs/choice-panel-audit.md`.

## Module 9 — Documents

Specs: `research/specs/documents.md` (MEP-922/MEP-928), `research/specs/documents-write-flows.md`
(MEP-927). ADR 0008 records the storage and access architecture; Addendum B
describes what is built, including the choices the reference does not answer. Implemented issues on `main`: MEP-930
(read-only main screen), MEP-989 (core service and types), MEP-995 (HTTP routes
and port), MEP-996 (folder empty state, D18–D21 controls, HTTP port wiring),
MEP-1022 (ADR 0008 Addendum A — read capability source).

### Read-only scope — done (MEP-930, MEP-989, MEP-995, MEP-996)

| # | Capability | Spec section | Evidence / tests |
| --- | --- | --- | --- |
| D-01 | Shell entry: Documents registered after Deals in the Sales group; navigation route `/tab/Documents` resolves | `documents.md` › H17, Metadata | `shell.test.tsx`; `nav.ts`; `documents-main.spec.ts` |
| D-02 | Main screen layout: narrow folder pane (My Folders highlighted, Team Folders disclosure and one entry with lock glyph, external file-service link D5) beside the embedded listing | `documents.md` › Layout and fields, D1–D5 | `documents-screen.tsx`; `documents-screen.test.tsx`; `documents-main.spec.ts` |
| D-03 | Listing header: breadcrumb with sub-folder menu (D6–D8), sort (D9), type filter (D10), list / compact / thumbnail view (D11), column choice (D14); Name and Last Modified sort from the header | `documents.md` › D6–D14 | `documents-screen.tsx`; `documents-screen.test.tsx` |
| D-04 | Populated root: one folder row with folder icon, name, uploader byline and modification date/modifier; select-all (D18) and row more-actions (D19) exposed in frame ARIA | `documents.md` › D15, D18–D19 (MEP-928 frame evidence) | `documents-screen.tsx`; `documents-screen.test.tsx` |
| D-05 | Existing-folder navigation: clicking the folder row opens a child breadcrumb (D20–D21) and renders the empty-folder illustration with heading "No items available."; Name/Last Modified header and D18/D19 absent in empty state; Sort/Filter/List and Details/assistant strip remain | `documents.md` › MEP-928 completed continuation | `documents-screen.tsx`; `documents-main.spec.ts` |
| D-06 | Right utility strip: Details (D16) opens a panel with type, location, size, people, access and versions; assistant (D17) is disabled | `documents.md` › D16–D17 | `details-panel.tsx`; `documents-screen.test.tsx` |
| D-07 | Documents core service on PostgreSQL and the private blob store | ADR 0008 Addendum B | `packages/core/src/documents/documents.int.test.ts` |
| D-08 | HTTP routes under `/crm/v2.2/documents` | ADR 0008 Addendum B | `apps/web/src/server/documents/routes.int.test.ts`; `apps/web/src/lib/documents/http-port.test.ts` |
| D-09 | ADR 0008 Addendum A accepted: read capability source and tenant route wiring confirmed; U2 group/role precedence gates write flows, not reads | ADR 0008 Addendum A (MEP-1022) | `docs/adr/0008-documents-storage.md` |

Open research (not defects): D4 team-folder entry has no safe unique exported selector and was not navigated (U2). D6 persistence unknown; not toggled. D11/D14 options, header sort cycle and reset remain unverified (U10). D16 exact content and persistence unproven (U11). Populated file rows, file detail, preview and format support are not observed (U5).

### Write flows

| Flow | State | Tests |
| --- | --- | --- |
| Team folders and subfolders: create, rename | Done | `documents.int.test.ts`; `documents-screen.test.tsx` |
| Upload by button and drag and drop, several files, 100 MB each, progress, retry, taken names | Done | `documents.int.test.ts`; `documents-screen.test.tsx`; `upload.test.ts`; `documents-main.spec.ts` |
| Preview of images, PDF and text; download | Done; other types download only | `documents-screen.test.tsx`; `documents-main.spec.ts` |
| New version, history, download and restore of a version | Done | `documents.int.test.ts`; `documents-main.spec.ts` |
| Move, Trash, restore, permanent deletion | Done | `documents.int.test.ts`; `documents-main.spec.ts` |
| Sharing with users and roles (view, edit, full access) | Done | `documents.int.test.ts`; `routes.int.test.ts` |
| Search by name | Done | `documents.int.test.ts` |
| Attach > Documents on record detail; attachments of own records in My Folders | Done | `attach-document-dialog.test.tsx`; `routes.int.test.ts`; `documents-main.spec.ts` |
| Links and external sharing, check-out, comments, cloud import, stored sort / view choice | Open | — |

## Module 10 — Email and calendar

Specs: `research/specs/email-inbox.md`, `email-message.md`,
`email-record-detail.md`, `email-settings.md`, `email-templates.md`,
`calendar.md`, `calendar-settings.md`, `email-calendar-metadata.md` and
`email-calendar-rule-check.md` (all under `research/specs/`). ADR 0009 records
the real-mail direction; `research/module-10-write-only-flows.md` records
unobserved write behaviour. Implementation umbrella: MEP-1036. This index
separates delivered UI and process-local services from live-provider and
persistence readiness; it does not certify full operational parity.

### Delivered scope — done

| # | Capability | Spec section | Delivery / evidence |
| --- | --- | --- | --- |
| EC-01 | Emails tab: folder navigation, conversation list, search and loading, empty, disconnected and error states | `email-inbox.md` › Layout, Flows and empty/error states | MEP-1050 (screen), MEP-1155 (HTTP loader); `apps/web/e2e/emails-inbox.spec.ts`. Reference inbox access was denied; this is the documented/fixture implementation, not a captured populated-inbox match. |
| EC-02 | Message/conversation reader with participant details, message body and action entry points | `email-message.md` › Layout, Control inventory, Flows and empty/error states | MEP-1050; `apps/web/e2e/emails-inbox.spec.ts`. Documentation baseline; exact reply quoting and provider results remain open. |
| EC-03 | Shared compose window with recipient, subject and body inputs; HTTP adapter and authenticated mailbox selection | `email-message.md` › Fields, Actions; write-only register W1–W4 | MEP-1094 (window), MEP-1093 (authorized process-local write routes), MEP-1219 (mailbox selector); `modules/emails/compose/mail-compose.test.tsx` and `http-port.test.ts` under `apps/web/src/`. Queue acceptance does not mean delivery. The body is formatted, templates can be inserted, and what is written is saved by itself as a draft (ADR 0009 Addendum A). Without a connected account Send says so and keeps the draft. |
| EC-04 | Emails related card on Leads, Contacts, Accounts and Deals: Mails/Drafts/Scheduled scope, empty states and record-scoped mail reads | `email-record-detail.md` › Control inventory, Fields and metadata, Flows and empty/error states | MEP-1049 (card), MEP-1106 (loader), MEP-1108 (record reads), MEP-1143 / MEP-1218 (port wiring continuation), MEP-1232 (scope and guard coverage); `apps/web/e2e/record-emails-card.spec.ts`. Automatic address matching does not include Deals. Drafts lists the reader's own drafts about the record and reopens them. |
| EC-05 | Native Events calendar in Day, Week and Month views, date navigation and event presentation | `calendar.md` › Layout, Control inventory, Documented views | MEP-1062 (views), MEP-1170 (range filtering and slot prefill), under MEP-1036; `apps/web/e2e/calendar.spec.ts`. Day resting evidence and documented alternative views are distinguished in the spec; external sync is not claimed. |
| EC-06 | Read-only email settings pages with resting controls and explicit setup/access gaps | `email-settings.md` › Final disposition — MEP-1160 accepted scope closure | MEP-1187; `apps/web/e2e/settings-email.spec.ts`. Scope includes Compose, sharing, organization addresses, custom fields, Parser access-gap and BCC resting surfaces; mailbox setup stays disabled; unobserved pages and settings writes remain gaps. |
| EC-07 | Email templates list, folders, module selector, list controls and later-module entries | `email-templates.md` › Layout, Control inventory, Flows and states | MEP-1080; `apps/web/e2e/settings-email-templates.spec.ts`. Create, edit, clone, move, favorite, share and delete are stored (ADR 0009 Addendum A). Associated Templates lists the templates chosen in cadence email steps and workflow emails. The editor has HTML source, tables, images, quotes and attachments, and a block layout (text, image, button, divider, spacer, columns) with gallery layouts; the reference's own editor body was not observed, so blocks, settings and gallery texts are ours. Folder order and statistics are not built. |
| EC-07a | Inventory templates: list, folders, sharing, gallery, editor, defaults | `email-templates.md` › Layout | Done (ADR 0048). The reference's own editor was not observed, so blocks, settings and designs are ours. `modules/inventory-templates/*.test.tsx`, `server/inventory-templates/inventory-templates.int.test.ts` under `apps/web/src/`. |
| EC-07b | Mail Merge templates and merging from the record menu and the list | `email-templates.md` › Layout | Done (ADR 0052): one PDF, a PDF for each record, print, attachment, e-mail. No `.docx`. `modules/document-merges/*.test.tsx`, `server/document-merges/document-merges.int.test.ts` under `apps/web/src/`; `apps/web/e2e/mail-merge.spec.ts`. |
| EC-07c | Unsubscribe links, public unsubscribe page, opt-out on every way of sending, mass e-mail with preview, limits, schedule and results | public documentation of the reference | Done (ADR 0051), without a mail provider. Left out: editing a planned mass e-mail beyond its time, follow-up mails, opened/clicked statistics. `server/mass-mail/mass-mail.int.test.ts`, `app/unsubscribe/unsubscribe-page.int.test.ts` under `apps/web/src/`; `apps/web/e2e/mass-email.spec.ts`. |
| EC-08 | Calendar Booking settings entry and business-hours prerequisite dialog | `calendar-settings.md` › Layout and observed prerequisite, Implementation boundary and gate questions | MEP-1121 (MEP-1036 child); `apps/web/e2e/settings-calendar-booking.spec.ts`. The prerequisite is delivered; booking administration and public reservations are not certified. |

### Write flows and operational readiness — open / deferred

Core helpers and process-local routes delivered under MEP-1036/MEP-1093 are
partial building blocks. The rows below retain the missing end-to-end flows
and unresolved observations; they do not imply that every underlying helper
is absent. W-numbers refer to `research/module-10-write-only-flows.md`.

| Flow / gap | Open decision or delivery boundary | Spec / evidence |
| --- | --- | --- |
| Durable mailbox, message and outbox storage | Stored since migration 0250 (drafts and templates since 0025). The Emails card of a record lists linked mail page by page and opens it; own mail can be marked read, unread or starred, shared, rescheduled and cancelled. Removing a member keeps linked and shared mail (migration 0251). The "Emails" filters of the list pages are not built. | ADR 0009 Addendum B; `apps/web/src/server/mail/README.md` |
| Live Gmail smoke and any reference write observation | ADR 0009 Q12: final action list and test window require board approval through MEP-1239; no live check or reference write is authorized by this checklist. Q13/Q14 safety conditions and the strict read-only rule remain in force. | ADR 0009 › Topic 8, Board questions; `email-calendar-rule-check.md`; W7/W8 and N1–N4 |
| Actual send, receive, scheduled delivery, reply/reply-all/forward and attachment transfer | MEP-1093/MEP-1219 provide staging routes and selection only; connected-account provisioning, the sender and provider delivery remain open under MEP-1036. Literal validation, quote format and result states remain research gaps. | W1–W4, W7/W8, W18; `email-message.md`; mail HTTP adapter README |
| Invitation delivery, RSVP, recurring-event write UI, drag/resize and external calendar synchronization | ADR 0009 calendar direction and W5/W6/W10/W17 do not certify these end-to-end flows; MEP-1062 delivers native views. Provider conflicts, deletion propagation and reference-specific RSVP vocabulary remain open at MEP-1239. | `calendar.md` › Open questions; `calendar-settings.md` › Documented scope and access gaps |
| Settings changes: signatures, mailbox connection, sharing preferences, organization addresses, custom fields, parser, BCC configuration, deliverability and tracking (unsubscribe links: done, ADR 0051) | MEP-1187 is read-only UI; signatures are kept per user since (editor and rules are a guess, the reference form was not seen). MEP-1160 closes further R5 capture scope with accepted gaps; it does not supply missing settings forms, saves or effects. BCC page-load side effects remain an explicit uncertainty. | `email-settings.md` › Final disposition; write-only register R5 and W7/W8/W12/W14/W15/W19 |
| Sharing of whole folders and folder order | Templates themselves are stored (EC-07); W9/N4 and R7 observation limits remain open for MEP-1239. | `email-templates.md` › Open questions; write-only register §9 |
| Business/personal hours, calendar defaults, meeting-provider setup, booking create/edit/publish and public reservations | MEP-1043 accepts documentation-only R6 closure; MEP-1121 delivers the prerequisite only. Post-configuration screens, defaults and validation remain gaps for MEP-1239. | `calendar-settings.md` › Implementation boundary and gate questions; write-only register R6 |
| Notify Email (CSV-09), tracking/bounce results and complete record-link/sharing behaviour | ADR 0009 and W11–W15/W19 retain the missing integrated flows and reference result-state questions. MEP-1093 supplies bounded manual link/sharing routes, not full UI/provider parity. Workflow-triggered mail W16 belongs to M12. | Write-only register W11–W16/W19; `email-record-detail.md` › Open questions and gate handoff |

### Module 10 — R9 documentation follow-up (MEP-1302)

Public first-party documentation checked 2026-10-24; **documented, not observed**.
Research pending UI Lead approval; no capture or application change.

| # | Question / proposed items | Disposition and remaining gate gap |
| --- | --- | --- |
| M10-R9-E1 | Mail entitlement/profile/setup — ED01 | Partly: documented prerequisites; capture-user diagnosis and route mapping unknown. |
| M10-R9-E2 | Sent/Drafts/Scheduled and tracking views — ED02–ED05 | Partly: folders and statistical semantics documented; exact list UI/columns and Tracked placement unobserved. Record-related scopes are distinguished. |
| M10-R9-E3 | List-load synchronization — ED06 | Trigger and endpoint still open; asynchronous propagation guidance is not a sync-on-read contract. |
| M10-R9-E4 | No mailbox — ED07 | Partly: setup prerequisite documented; exact disconnected design unknown; access denied and empty folder remain separate. |
| M10-R9-C2 | Week/Month — CD01 | Partly: ranges, work-week preferences and all-day separation documented; geometry and existing board card on MEP-1013 remain open. |
| M10-R9-C3 | Tiles — CD02/CD03 | Partly: icons, colors and hover information documented; overlap, overflow and recurrence decoration remain open. |
| M10-R9-C4 | Hatch/current time — CD04 | Partly: cursor/working-hours/clock concepts documented; captured hatch identity and marker placement unknown. |
| M10-R9-C5 | Date persistence — CD05 | Still open; range navigation does not establish persistent selected date. |

Sources, per-question consequences and proposed inventories are in
`email-inbox.md` and `calendar.md` › R9 — documentation-based answers.
EC-01/EC-05 above remain delivery records; these research findings do not
retroactively certify their visual parity or resolve the Module 10 gate.

### Module 10 gate

Board gate MEP-1239 remains **open**. Rows EC-01–EC-08 record delivered
surfaces and their implementation issues, with the access and documentation
limits preserved. The gate must report the operational and write-flow gaps
above, distinguish synthetic/process-local checks from live Gmail evidence,
and obtain the pending board decisions before claiming full readiness.
No reference CRM access or capture was performed for this checklist update
(MEP-1265).

## Module 11 — Customization

Specs: `research/specs/customization-modules-fields.md`,
`customization-company-locale.md`, `customization-personal-locale.md`.
Closing QA is MEP-1349 on `main` `72f020a1`. The twelve minor findings were
fixed in MEP-1352 and merged (`c8b5e697`, head `e15ec9e6`); Grok QA accepted
that head by side-by-side comparison. Rows below are the MEP-1349 `parity`
proposal adjusted to that fixed state. This checklist update did not open the
reference CRM (MEP-1353).

### Modules and Fields

| # | Surface | Closing QA result | Verification |
| --- | --- | --- | --- |
| M11-MF-01 | Tab strip: Modules, Web Tabs, Global Sets, Deal Management; Modules selected | Done | `m11r1-modules-base` MF-36–39; MEP-1349 |
| M11-MF-02 | Toolbar: module search, Custom Module, Team Module, assistant action, Create New Module | Done. The assistant control is a framed button with its own icon, carries no vendor or product name, and stays inert. Create New Module makes an organization module (ADR 0025) or a team module (ADR 0046) | MF-40–42; MEP-1352 item 4 |
| M11-MF-03 | Table columns: Displayed In Tabs As, Module Name, Teamspace, Shared To, Last Modified, Status | Done | MF-43–73 |
| M11-MF-04 | Module rows, including Workqueue between Home and Leads, with `1 Teamspaces` and a green status switch | Done. Workqueue was missing at closing QA and was added in MEP-1352 | MEP-1352 item 1 |
| M11-MF-05 | Green status switch; information icon only beside the Leads and Contacts switches | Done. The icon was absent at closing QA | MEP-1352 item 2 |
| M11-MF-06 | Leads Layouts: Back to Modules, module list, Layouts tab, Create New Layout, Standard row, overflow menu, status switch. No second settings sidebar and no static "Modules and Fields." title | Done. The double sidebar and static title were removed in MEP-1352 | ML-01–53; MEP-1352 items 3 and 7 |
| M11-MF-07 | Leads Fields: Field Listing, Field Permissions and AI Governance as a pill segment with Field Listing selected; search; Create and Edit Fields; Fields, Data Type and Custom Field columns. Labels are alphabetical (Address, address subfields, Annual Revenue, Company) | Done. Closing QA still had schema order and underline tabs | FL-01–54; MEP-1352 items 5 and 6 |
| M11-MF-08 | Contacts, Accounts and Deals layouts and fields on the dynamic routes, with the correct schema fields. Contacts and Accounts layouts hide the overflow menu, as in the reference | Done | MEP-1202; `m11r4-*` |
| M11-MF-09 | Validation Rules tab: explanation, Create New Validation Rule, columns Field Name, Validate Using, Executes On, Last Modified and Status, "No Rules Configured." | Done. The reference's rule editor was not observed; ours is one window with field, conditions, message and occasion | `validation-rules-screen.test.tsx`; `packages/core/src/customization/validation-rules.test.ts` |
| M11-MF-10 | Layout Rules tab: explanation, New Layout Rule, columns Name, Primary Field, Last Modified and Status, "No Rules Configured."; Show Fields, Show Sections and Set Mandatory Fields; the "Mandatory fields form" window | Done. The rule editor of the reference was not observed; behaviour follows its public documentation | `layout-rules-screen.test.tsx`, `layout-rules-form.test.tsx`; `packages/core/src/customization/layout-rules.test.ts` |
| M11-MF-11 | Security Control entries Audit Log and Login History; the pages themselves were not seen | Built from the names. Audit Log lists changes of settings (stored in `audit_log`, append-only) and, for the Administrator profile, changes of records (from the record history), newest first, with entity, action, user and period filters. Login History lists sign-ins of members with address, browser and result. Both need User Management. Guesses: columns, filters, permission, unlimited retention, failed sign-ins listed | `packages/core/src/audit-log`, `audit-log.int.test.ts`, `settings-security.test.tsx` |
| M11-MF-13 | Record Locking Configuration tab: explanation, Configure Now, one configuration per module with Manually, Automatically, profiles, restricted actions and fields allowed to be edited; leaving changes behind asks first | Done. The rule window, the configured page and the locked record were not observed; they follow the public documentation. Meetings, Calls and Campaigns have no lock field, so their tab is off | `locking-screen.test.tsx`, `record-lock.test.tsx`, `record-locking.int.test.ts`; `packages/core/src/records/fixture/locking.test.ts` |
| M11-MF-12 | Map Dependency Fields tab: explanation, layout, Create Map Dependency, columns Parent Field, Child Field and Last Modified; the mapping grid with search, preview and the wide selector | Done. Forms offer only the mapped values and empty a value that no longer fits; the server refuses the rest. The delete confirmation and the mass update of a value that does not fit (the whole update is refused) were not observed | `map-dependency-screen.test.tsx`, `dependent-fields-form.test.tsx`; `packages/core/src/customization/field-dependencies.test.ts` |
| M11-MF-13 | Links tab: explanation, Create New Link, columns Link Name, Description, Allowed Profiles and Last Modified, "No Links found."; window with name (50), description (250), URL (3000) with the `#` field list, encoding, locked "Expose to CRM users" and profiles; at most 10 links a module; shown on the record page | Done. Guessed: the permission is module customization; people's names, choices and linked records are written as shown, numbers and dates as stored; hidden fields stay empty; UTF-16 is big-endian without a byte order mark and a character the encoding lacks becomes `?` | `modules/custom-actions/links.test.tsx`; `custom-actions/address.test.ts`; `custom-actions/links.int.test.ts`; `custom-links.int.test.ts` |
| M11-MF-14 | Buttons tab: explanation, Create New Button and no table while empty; form with name (30), description, action, page, position, URL, encoding, layouts and profiles; at most 50 buttons a module; places create/clone, edit, details, utility menu, each record, mass action menu and related list | "Invoke a URL", "Open a Web Tab", "Function" and "Kiosk" are done in every place; a web tab opens in a new browser tab and its button is shown only to people who may open that tab. A function runs with the rights of whoever presses, gets field values, the record or the ids of the chosen records, and its result or error is shown; only administrators connect one. A kiosk placed on record pages from the kiosk page is the same button. A function or kiosk cannot be deleted while a button uses it. Widget, client script and execution prompt are shown but disabled; the wizard place is disabled too, and create buttons are left out while a wizard is open. Guessed: the columns of the filled list; a mass button takes at most 100 records and joins their values with commas; a row button stands in the menu of the table row; the administrator chooses the related list, whose button takes the values of the open record | `modules/custom-actions/buttons.test.tsx`; `custom-actions/buttons.int.test.ts`; `custom-buttons.int.test.ts`; `button-targets.int.test.ts`; `e2e/custom-buttons.spec.ts` |
| M11-PL-01 | Pipelines settings page: empty state with three cards, Create Pipeline (name, layout, stages, default), order, edit, delete with a new stage for every stage in use | Done. The list and the delete window were not seen in the reference; order is changed with buttons | `pipelines-screen.test.tsx`, `pipeline-service.test.ts` |
| M11-PL-02 | Stage-Probability Mapping: stage name, probability, record category, forecast category; add, rename, order, remove | Done. What a new probability does to stored deals is not documented: deals that follow their stage change, others stay | `pipelines-screen.test.tsx`, `pipeline-service.test.ts`, `service.int.test.ts` |
| M11-PL-03 | Pipeline on deals: form, stage bar, board, conversion, blueprint | Done | `deals-board-conditions.test.tsx`, `deals-stage-utils.test.ts`, `deal-start.test.ts`, `setup.test.ts` |
| M11-GS-01 | Global Sets page: search, Create Global Set, columns name, used in, created by and modified by; the ready-made sources, industries, countries and states; window with name, description, values (order, colors, unused, predefined and bulk values) and order preference; pick list fields take their values from a set | Done. The windows for a removed value and for a field that joins a set were not seen in the reference; a multi-select field can use a set, and a set in use cannot be deleted | `global-set-service.test.ts`; `global-sets-screen.test.tsx` |

### Company details and currencies

| # | Surface | Closing QA result | Verification |
| --- | --- | --- | --- |
| M11-CD-01 | Tab strip: Company Details, Fiscal Year, Domain Mapping, Business hours, Holidays, Currencies, Hierarchy Preference. No static "Company Details." title | Done. The static title was removed in MEP-1352 | CD-48–54; MEP-1352 item 9 |
| P2-HP-01 | Hierarchy Preference: role or reporting hierarchy, people without a manager, "Reports To" per user | Done, see [ADR 0056](adr/0056-reporting-hierarchy.md) | `hierarchy-screen.test.tsx`, `reporting-hierarchy-access.int.test.ts`, `e2e/settings-hierarchy.spec.ts` |
| M11-CD-02 | Identity card: organization name, edit pencil, org id, email, phone, mobile, fax, website and address icons | Done | CD-55 |
| M11-CD-03 | Access URL heading, edit pencil, URL value and copy control | Done | CD-56–57 |
| M11-CD-04 | Locale Information with the Time Zone row and edit pencil | Done | CD-58 |
| M11-CD-05 | Team Licenses explanation and a disabled Get Team User License button. A neutral note is available on hover | Done. The copy and button were missing at closing QA | CD-59–60; MEP-1352 item 8 |
| M11-CD-06 | Currencies confirmation: Help, home-currency notice, Turkish Lira - TRY suggestion, Change Home Currency and Yes, Confirm Home Currency | Done | `m11r2-currencies` CR-61–63 |

### Personal settings

| # | Surface | Closing QA result | Verification |
| --- | --- | --- | --- |
| M11-PS-01 | Personal Settings selected, Accessibility present. No static "Personal Settings." title | Done. The static title was removed in MEP-1352 | PL-48–49; MEP-1352 item 12 |
| M11-PS-05 | Day, night and automatic look, light or dark side menu and thirteen theme colours in the profile panel | Done. Names and shades of the colours are a guess | Public help pages; ADR 0061 |
| M11-PS-06 | Accessibility page beside Personal Settings: vision, keyboard and interaction, with search and reset; a short panel in the footer | Done but the voice assistant | Public help pages; ADR 0061 |
| M11-PS-07 | MCP servers: the page in the menu and under Developer Hub, details with address, setup steps and access list, consent, connected AI tools in Personal Settings | Data Insights and Data Operations done; Module Customization and Automation later. Steps of two clients, place of the connected tools and all defaults are guesses | Reference page read on 2026-12-24; ADR 0062 |
| M11-PS-02 | Profile card: name, Administrator, role and organization, email, pencil, and an about-80px circular silhouette | Done. Closing QA still showed a 40px initial | PL-50–53; MEP-1352 item 10 |
| M11-PS-03 | User Information: Hide Details with an up chevron; First Name through Date of Birth; labels right-aligned | Done. The chevron and alignment were fixed in MEP-1352 | PL-54–65; MEP-1352 items 11 and 12 |
| M11-PS-04 | Address Information with street and city rows | Done | PL-66 |

### Record-screen projection (MEP-1196 spot check)

| # | Surface | Closing QA result | Verification |
| --- | --- | --- | --- |
| M11-RS-01 | Leads list: schema projection, filter panel, columns, paging and actions | Done | `/tab/Leads/list`; MEP-1349 |
| M11-RS-02 | Leads create: fields in layout order, TL on the currency field, required-field rules | Done | `/tab/Leads/create` |
| M11-RS-03 | Leads detail: stage strip, summary, details and related lists | Done | `/tab/Leads/:id` |
| M11-RS-04 | Contacts form and detail, including the organization date placeholder DD.MM.YYYY | Done | `/tab/Contacts/*` |

Screens compared at closing QA and again after the fix: Modules and Fields,
Leads Fields, Leads Layouts, Company Details and Personal Settings. No
developer or test control remained on those screens. Evidence specs:
`e2e/settings-modules.spec.ts`, `e2e/settings-company.spec.ts`,
`e2e/settings-personal.spec.ts` (MEP-1352 handoff, 39 tests with the Activities
set). This section does not reopen write flows that the specs still mark
unobserved.

## Module 12 — Automation

Research: `research/specs/automation-rules.md` (R1 approved; R2 evidence retained;
MEP-1253 R3 documentation-based inventory pending UI Lead review). MEP-1234 accepted
the documentation-based continuation; R3 certifies no unseen visual parity or
implementation completion. Earlier R1/R2 gap rows below remain historical evidence.
Workflow and assignment rules can now be built, act on records and keep an execution log;
ADR 0013 › Implementation says how, and what is not built. Functions (JavaScript only) and
schedules exist too; ADR 0032 says how they run and what is left out. ADR 0035 covers what their
code reaches besides records: variables, stored queries and connections to outside services, and the
page about the REST API.
Saved actions, connected workflows and circuits were built from read-only looks and the public help
pages; ADR 0038 says how they work and marks what was guessed.

| # | Capability | Research evidence / disposition |
| --- | --- | --- |
| M12-R1-01 | Assignment Rules introductory screen and numbered controls | Observed A0; read-only local fixture slice can follow spec approval |
| M12-R1-02 | Workflow Rules list, filters, columns and row menu | Unresolved U1: base and targeted capture fail to load route content; not a zero-rule state |
| M12-R1-03 | Workflow detail: trigger, criteria, immediate/scheduled actions | Unresolved U2; public-documentation functional summary only |
| M12-R1-04 | Assignment populated list/detail: entries, criteria, recipients and round robin | Unresolved U3; no existing row exposed; documentation-only concepts |
| M12-R1-05 | Builders, scheduling and write validation | Deferred U4/U7; never exercised in reference CRM |
| M12-R1-06 | Metadata and safe evidence | Workflow export unsupported; Assignment export null; not schema sources. All capture click/step arrays empty; background writes blocked |

| M12-R2-01 | Workflow bounded recapture / paint evidence | W2/W3: exactly two attempts (12s/20s final wait), painted shell and route-model errors; no normal list/empty/detail certified (U1/U2/U5) |
| M12-R2-02 | Assignment Thresholds and assistant tab targets | Navigation-only requests via exported links; both skipped by dangerous-attribute guard. No destination body certified; no additional UI slice unlocked. Thresholds were built later (ADR 0013) from a look at the form and the vendor's help; the assistant tab is still missing |
| M12-R2-03 | Assignment existing detail | No existing row exposed; U3 remains open; no creation or guessed identifier |

### Module 12 — R3 documentation-based read-only continuation

| # | Capability | Research evidence / disposition |
| --- | --- | --- |
| M12-R3-01 | Workflow list | WL1–WL11: D1 concepts plus explicit interpretation; port mapping includes get-only trigger summary; U8/U10/U11/U12 |
| M12-R3-02 | Workflow detail | WD1–WD6: trigger, conditions, immediate/scheduled actions and timing; D1 + current port; U9/U13/U16 |
| M12-R3-03 | Populated Assignment list / introductory transition | AL1–AL5: A0/A7/A8 pattern, D2 concepts and explicit interpretation; U11/U12/U14 |
| M12-R3-04 | Assignment detail | AD1–AD7: entry sequence, conditions, recipients, distribution, availability, fallback; D2/D3 + port; U7/U13/U14/U16 |
| M12-R3-05 | Write controls | RC1–RC6: proposed hidden controls / static activation text; U15 decision remains for UI Lead; no writes or execution |
| M12-R3-06 | Implementation boundaries | MEP-1255 maps to AL/AD; MEP-1256 maps to WL/WD; both share applicable RC inventory. U1–U16 retained; no new capture or model change |

## Module 13 — Reports and Analytics (R1 research)

Source: `research/specs/reports.md` (MEP-1211). Research only; no implementation
or module gate is claimed. Module 2+ inventory parity applies.

| # | Surface | Evidence / status | Remaining boundary |
| --- | --- | --- | --- |
| RP-01 | Reports populated All Reports list, toolbar, columns and row affordances | `m13r1-reports-main`; H01–H47, R01–R07 inventory | Search, category persistence, selection and favorite actions untested |
| RP-02 | Report folders / folder contents / empty list | Open U1–U3; no report-folder pane or safe folder link in captured state | No view preference changed; no folder created; empty report result is distinct |
| RP-03 | Existing report view with empty result | `m13r1-report-detail`; V01–V10 inventory; one navigation-link click | Other report types, populated data, filters, sorting and menu actions unobserved |
| RP-04 | Analytics initial overview and visible card regions | `m13r1-analytics-entry`; A01–A12 inventory; zero clicks | Automatic metadata PUT blocked; runtime errors; detailed dashboard research is R2 |
| RP-05 | Metadata and read-only safety | Module index entries present; no dedicated field schemas; all capture meta audited | No writes, export, scheduling, sharing, favorites or preference changes authorized |

All three captures remain local in the research workspace. Guarded background
requests: reminder/status/telemetry in every capture; an additional automatic
Analytics metadata update was blocked on entry. No guard was relaxed and no
reference mutation is evidenced. U1–U7 remain research questions rather than
approved product behaviour. First recommended implementation slice is the
observed read-only Reports list only, pending UI Lead review.

### Module 13 — Working reports

The Reports list and report pages are functional: search, categories, folders,
favourites and last views per person, clone, delete and restore; reports on all
14 record modules with nested groups, summaries, sorting and conditions; CSV and
spreadsheet export "as shown" or "details only". An open report can be filtered by
up to five date, checkbox, person or picklist conditions; the filter is never
stored. One chart per report (`report_charts`) draws the same records as the
table, filter included. Whoever may edit a report may change its chart;
administrators may also give ready-made reports one. A level of groups follows its
values or the first summary, highest or lowest first. Ready-made reports are part of the
application: every organization has them, and a person changes a copy. The names of those
over orders, vendors, accounts and contacts come from the reference list and its public
help; their columns are our choice. Known gaps:

- Reports are never mailed: "Send Email" and schedules say that no mail account
  is connected.
- Per-message metrics (opened, clicked, bounced, replied, …) are not recorded.
  Ready-made outreach reports leave these columns empty and say so.
- Rows show each amount in its own currency; groups, totals and charts are in the
  home currency only.
- Dashboards offer Anomaly Detector, Cohort, Quadrant, Zone, Comparator and Stage with
  the styles, fields and defaults seen in the reference forms, shortened numbers (not for
  the anomaly detector) and component filters. The author can let people narrow the whole
  dashboard by up to five fields of one module, or by owner, created and modified time of
  every module; a component the filter does not reach says so, and each person can keep a
  filter. Tags are not offered. The limit of five is a guess. A dashboard holds 20 components and a set
  of conditions 10; stored components beyond that stay. Still guessed: an unusual period
  is outside two standard deviations and 10 % of up to six earlier periods; the zone of a
  group is the worse one of its two values; comparator changes refer to the column before
  for periods and to the first column otherwise. Quarters and years
  follow the fiscal year of the organization, as in reports. Fiscal weeks, of the
  comparator and the anomaly detector, count from the first day of a custom fiscal
  year and are calendar weeks in a standard one: how the reference counts them there
  is not known.
  Stages come from the record timeline: a record without a recorded creation counts in
  its first known stage from the day it was created, and the component names how many.
- Matrix reports are not offered. Sharing is organization-wide:
  "Shared Reports" lists the reports other people created.

### Module 13 — R2 evidence audit and accepted access gaps (MEP-1224)

Source: R2 section of `research/specs/reports.md`; UI Lead closure decision
MEP-1230. Reports evidence accepted despite the ambiguous readiness probe; no
recapture. Analytics behaviour and the implementation gate remain unapproved.

| # | Surface | Evidence / status | Remaining boundary |
| --- | --- | --- | --- |
| RP-R2-01 | Reports folder/category boundary | `m13r2-reports-base`: painted list, no folder pane, 298 controls; H01–H47, R01–R08 | Exit 2: ambiguous probe (three matches); content independently verified and accepted. No retry; U1/U2 remain access gaps |
| RP-R2-02 | Existing overview components | Retained `m13r1-analytics-entry`; AC01–AC09 cross-reference A10–A12 | Four KPI cards, two target charts, three partial lower cards; full tables/drilldown unknown |
| RP-R2-03 | Dashboard list, scope and periods | Closed selector and displayed scope/period captions only | Access gap accepted; no safe existing-dashboard link exposed; no selection or preference changed |
| RP-R2-04 | Analytics automatic-write boundary | R1 metadata PUT blocked; no R2 entry or repeat | U5 remains an accepted access gap; no re-entry, guard change or successful-initialization inference |
| RP-R2-05 | Capture safety ledger | New capture: zero clicks/steps, seven blocked background requests; external visitor-trigger POST same count as R1 | MEP-1230: no new capture; bounded research closed. AC01–AC06 resting presentation only, incomplete initialization caveat |

### Module 13 — R3 category selector and mandatory stop (MEP-1281)

Source: R3 in `research/specs/reports.md`; partial research awaiting UI Lead.

| # | Surface | Evidence / status | Remaining boundary |
| --- | --- | --- | --- |
| RP-R3-01 | Category selector open/closed | `m13r3-reports-category` step-1/step-2; R09–R19, seven visible category options, search and footers; Escape closes R01 | U2 partial: no selection, persistence or scrolled folder catalogue verified |
| RP-R3-02 | Empty report search | No third capture or query entered | U3 open: category capture exceeded non-GET baseline; tool also lacks text entry/clear |
| RP-R3-03 | Paint and safety audit | Base and category readiness passed; 0/1 clicks, 0/2 steps; 2/5 blocked requests | Category adds URL-monitor POST ×2 and log POST ×1, all blocked; mandatory stop, no retry; successful visitor-trigger POST count stays one |

No category, folder, preference or report was changed. No implementation or
module gate is claimed. U1 and U4–U7, plus R2 Analytics gaps, remain open.

## Module 14 — Home and Workqueue (R1 research)

Source: `research/specs/home-workqueue.md` (MEP-1241). Bounded read-only
inventory, pending UI Lead approval; no implementation or module gate claimed.

| # | Surface | Evidence / status | Remaining boundary |
| --- | --- | --- | --- |
| HW-01 | Current Home onboarding and shell | `m14r1-home-default`; S01–S47, H01–H09; compared with both earlier Home captures | U1: completed-onboarding dashboard, page switcher and widget empty states unobserved |
| HW-02 | Workqueue welcome entry | `m14r1-workqueue-entry`; one existing navigation-link click; W01–W29 | U2/U6: modal left open; underlying controls partly occluded, destination completeness uncertified |
| HW-03 | Queue sections, counts and Tasks fields | Screenshot fragments plus explicit export-only inventory; Tasks metadata cross-check | U4: zero badges are not empty tables; no queue, period, filter, sort or row action operated |
| HW-04 | Capture safety | Both pre-capture Home gates passed; 4/6 blocked requests; no guard changes | U3: automatic user-preference PUT on Workqueue entry blocked; no retry or further capture |
| HW-05 | First slice proposal | Local fixture-backed read-only Workqueue entry; reuse shell/list/detail components | Broader interactive queue and Home dashboard await evidence and approval; no implementation opened |

### Module 14 — R2 documented functional surfaces (MEP-1290)

Source: R2 in `research/specs/home-workqueue.md`; public documentation reviewed
2026-10-24. **Documented, not observed**; pending UI Lead approval. No capture or
reference interaction; R1 entry evidence and safety boundaries remain unchanged.

| # | Surface | Evidence / status | Remaining boundary |
| --- | --- | --- | --- |
| HW-R2-01 | Home page model and catalogue | D1/D4/D5; HD01–HD17 | U1 partly; actual page list, formulas and most empties unknown; default-page documentation conflict retained |
| HW-R2-02 | Home Open Activities | D2; HD13 field matrix and four timeline choices | Phased availability; not Workqueue options; preference controls never operated |
| HW-R2-03 | Workqueue functional candidates | D3; WD01–WD10 | U4 partly; exhaustive periods, sort, row geometry and empty results unresolved |
| HW-R2-06 | Queues made by users (WD05–WD07) | Done: a queue is a module plus a list view; queue views are ordered, hidden, shared and deleted, at most 15 queues each; read with the viewer's rights | Suggested queues, the look of the queue view chooser and exact sharing rules unobserved; Filter, other users' queues and job queues still unavailable |
| HW-R2-04 | Research limits | U1/U4 partly; U2/U3/U5/U6 still open | Welcome, blocked preference PUT and runtime completeness unresolved; no re-entry or guard changes |
| HW-R2-05 | Fixture proposals | H-F1/H-F2/W-F1/W-F2; reuse shell/list/record components | Research approval and bounded implementation scope required; no code, Phase 2 or module-gate claim |

## Module 15 — Visits and Social (R1 research)

Source: `research/specs/visits-social.md` (MEP-1257). Bounded read-only
inventory pending UI Lead approval; no implementation or module gate claimed.

| # | Surface | Evidence / status | Remaining boundary |
| --- | --- | --- | --- |
| VS-01 | Visits introduction and shared shell | `m15r1-visits-entry`; S01–S54, V01–V09; painted tracking introduction | U1/U2: enabled list, columns, filters and record Visits cards unobserved |
| VS-02 | Social disconnected introduction | `m15r1-social-entry`; SO01 and shared shell; no streams or tabs | U3/U4: external account/brand setup and connected states unobserved |
| VS-03 | Historical Contact Social card and Lead rail entry | `m2d2-card-invoices`, `leads-detail`; RC01–RC04, RL01 | U5: dated evidence; Lead card export-only; association never attempted |
| VS-04 | Safety and evidence completeness | Both new paint gates passed; zero clicks/steps; 3/2 background POSTs blocked | Shell diagnostics retained; no setup, preference, tracking or account writes allowed |
| VS-05 | First slice proposal | Fixture-backed disconnected entry and optional existing Contact Social card | Approval required; no fabricated populated schema or external integration |

### Module 15 — R2 documented enabled surfaces (MEP-1272)

Source: R2 in `research/specs/visits-social.md`; public documentation reviewed
2026-10-24. **Documented, not observed**; pending UI Lead approval. R1 painted
inventories remain unchanged; no integration or capture tool used in R2.

| # | Surface | Evidence / status | Remaining boundary |
| --- | --- | --- | --- |
| VS-R2-01 | Visits list and detail | D1/D2/D8; VD01–VD07; field catalog, six standard views, CRM groups, Actions Performed | Default columns/order, Top criteria and row menus unknown; no fabricated table parity |
| VS-R2-02 | Lead/Contact Visit Summary and Visits related list | D3; eight summary fields, five related-list fields, portal selector VD08 | Conditional integration state; not an Accounts Visits card; eight/seven-field documentation discrepancy retained |
| VS-R2-03 | Social enabled module | D5/D7; SD01–SD05/SD10; documented tabs, filters and prerequisites | Actual account entitlement, enabled layouts, errors and preference persistence unobserved |
| VS-R2-04 | Associated Social record state | D5/D6; SD06–SD09; RC02/RC03 documented outcomes; Leads/Contacts/Accounts scope | Historical link behaviour not recaptured; record-layout variants and Facebook association flow unresolved |
| VS-R2-05 | Questions and next slices | U1–U5 partly narrowed; U6 still open; S3 Visits / S4 Social read-only fixture proposals | Implementation approval required; no setup, association, outbound actions or gate claim |

### Module 15 — closing QA (MEP-1350, fixes MEP-1351 / MEP-1357)

Source: the MEP-1350 `parity` proposal, compared at 1470×835 against the
English Visits entry, Social entry and Contact Social captures. Enabled Visits
and connected Social had no English capture. Blocking findings 1–13 and minor
finding 16 were fixed in MEP-1351; the CI follow-up MEP-1357 (head `85002da5`)
merged as `e2d9b12f`. Grok QA accepted the screen fixes and, separately, the
retired font-weight change. Findings 14, 15 and 17–19 stayed open on purpose.
This checklist update did not open the reference CRM (MEP-1353). R1 and R2
rows above stay historical research evidence.

| # | Surface | Closing QA result | Verification |
| --- | --- | --- | --- |
| VS-QA-01 | Visits entry carousel V01–V08 | Done. Arrows and six dots; first dot selected | MEP-1350 |
| VS-QA-02 | Visits Get Started (V09) | Done. The extra "not available in this build" sentence is gone. The button is blue. A click shows a neutral administrator message; live tracking setup is not claimed | MEP-1351 item 1 |
| VS-QA-03 | Visits service attribution line | Partial, accepted. Neutral wording; the vendor name is omitted on purpose and the line sits in the reference place | MEP-1350 item 15 |
| VS-QA-04 | Visits promotional artwork and slide sentence | Done. Original visitor-panel artwork replaced the wireframe, and the green Live label was removed from that artwork. The slide sentence matches the spec meaning | MEP-1351 items 2–3; redelivery removed Live |
| VS-QA-05 | Social Let's Get Started (SO01), illustration and body sentence | Done. Green button, no build sentence, two linked network jars, and the full sentence including "valuable" and "through social media" | MEP-1351 items 4–5 and 16 |
| VS-QA-06 | Social rail selection | Done. The selected Social row is fully visible | MEP-1351 item 6 |
| VS-QA-07 | Shared shell controls that are present (search, create, calendar, setup, profile) | Done | S34 S35 S38 S40 S41 |
| VS-QA-08 | Shared shell controls still absent (Agents, MCP, teamspace search, assistant, notifications, marketplace, app grid, bottom tray) | Open, deferred. Belongs to the global shell package, not this module fix | MEP-1350 item 14; S06 S07 S09 S11 S36 S37 S39 S42 S43–S54 |
| VS-QA-09 | Visits enabled-empty column and filter controls (VD01 VD02) | Partial. No English capture; plain selects only | MEP-1350 |
| VS-QA-10 | Visits enabled-empty actions VD03 and VD07 | Done for the developer sentence. "not available in this build" was removed | MEP-1351 item 7 |
| VS-QA-11 | Visits populated list columns and row link | Partial. No English capture | MEP-1350 |
| VS-QA-12 | Visits populated row values | Done. Synthetic Agent / Synthetic Owner replaced by the ordinary seeds (Chrome / macOS, Support Representative) | MEP-1351 item 8 |
| VS-QA-13 | Visits Top views ranking message | Partial, accepted. No English capture; the criteria were an open research gap | MEP-1350 item 17 |
| VS-QA-14 | Visit detail field grid and Actions Performed | Partial. No English capture | MEP-1350 |
| VS-QA-15 | Visit detail notes, attachments and Visits navigation state | Done for the closing defect. Developer copy was removed and Visits keeps `aria-current` on the detail route | MEP-1351 item 9 |
| VS-QA-16 | Social connected tabs and filters (SD01–SD03) | Partial. No English capture | MEP-1350 |
| VS-QA-17 | Social dashboard copy and unavailable Monitor, Post and Activity actions | Done for the developer copy. The dashboard reads "4 social interactions." The build banner is gone and unavailable actions are compact secondary buttons with an administrator message | MEP-1351 items 10–11 |
| VS-QA-18 | Social permission denied | Partial, accepted. One sentence and no build banner; no English capture | MEP-1350 item 19 |
| VS-QA-19 | Lead Social rail entry (RL01) | Done | MEP-1350 |
| VS-QA-20 | Lead and Contact Social card (RC02 RC03) and Contact rail/up (RC01 RC04) | Done. Network marks and the Facebook association sentence are on the card. Contact rail entry and the up control were already present | MEP-1351 item 12 |
| VS-QA-21 | Account Social rail | Done. The rail entry is enabled and focuses `#related-list-social` | MEP-1351 item 13 |
| VS-QA-22 | Lead and Contact Visit Summary and Visits related list | Partial, accepted. Not painted in R1; R2 is documentation only; the cards are absent here | MEP-1350 item 18 |

Evidence specs from the MEP-1351 handoff, with the Activities set:
`e2e/visits-social-entry.spec.ts`, `e2e/visits-enabled.spec.ts`,
`e2e/social-connected.spec.ts` (36 tests). MEP-1357 re-checked
`e2e/visits-social-entry.spec.ts` after the font-weight fix. No developer or
test control remained on the accepted entry screens.

### Module 13 — R4 documentation-based functional spec (MEP-1303)

Source: R4 in `research/specs/reports.md`. Public help only; no capture or
reference action. All RD/AD entries are **documented, not observed** and await
UI Lead approval. R1–R3 observations and stop boundaries remain unchanged.

| ID | Scope | Evidence / functional coverage | Remaining boundary |
| --- | --- | --- | --- |
| RP-R4-01 | Report result types and operations | RD01–RD08, RD12: types, grouping, aggregates, sorting, filters, joined results and action capabilities | U4 partly answered; actual populated layouts, report drilldown, defaults and sort cycles open |
| RP-R4-02 | Reports management | RD09–RD11, RD13–RD14: sharing, scheduling, export, Favorites folder and permission vocabulary | U6 partly answered; menu order, favorite persistence, account grants and validation open; no writes authorized |
| RP-R4-03 | Analytics catalogue and configuration | AD01–AD11: catalogue, component families, periods, filter scopes, sharing, drilldown and permissions | R2 gaps narrowed through docs only; U5 open; no re-entry or initialization acceptance |
| RP-R4-04 | Question disposition / fixture handoff | U1/U2/U4/U6 partly answered; U3/U5/U7 open; F1–F5 map to existing read-only ports/screens | Grouped/matrix, catalogue and drilldown contracts need separate approval; no app code or module gate |

## Phase 2 — Forecasts

The reference was observed on an account without forecasts; behaviour behind the first screens
follows its public documentation. Rows marked "guess" were neither seen nor documented.

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-FC-01 | Empty page with three cards and Configure Now | Done; only the Administrator profile configures | `modules/forecasts/forecasts.test.tsx` |
| P2-FC-02 | Configuration: model, hierarchy, Deal Revenue (Amount or Expected Revenue), Deal Quantity, fiscal year with Manage, category names and stages, two own categories | Done. Territories can be chosen once there are some (ADR 0040), and deal splits once they are on (ADR 0049) | `packages/core/src/forecasts/service.int.test.ts` |
| P2-FC-03 | Forecast for a month, period or quarter, two years back to one ahead, all deals or conditions, at most 20 open | Done. Clone proposes the next period (guess) | `forecasts.test.tsx`, `service.int.test.ts` |
| P2-FC-04 | Targets for company, roles and users; a target that differs from the sum below is marked and can be saved | Done. Bottom-up: a person proposes, the superior approves or rejects (details are guesses) | `target-drafts.test.ts`, `service.int.test.ts` |
| P2-FC-05 | Target, achieved, gap, open deals per category, with the deals behind each number; filters by type, year, role or user | Done. Numbers are read live, not every two hours; the gap is target minus achieved | `lib/forecasts/actions.int.test.ts` |
| P2-FC-06 | A member sees only their part of the hierarchy, a shared role included | Done | `service.int.test.ts` |
| P2-FC-07 | An ended period keeps numbers, targets, hierarchy and deals | Done, within a minute of the end and at the latest when it is read | `service.int.test.ts` |
| P2-FC-08 | Changing the model deletes open and archives completed forecasts; changing the days of the fiscal year deletes all | Done, each after a warning with the count | `service.int.test.ts`, `fiscal-year-screen.test.tsx` |

## Phase 2 — Wizards

Behaviour that was neither seen nor documented is marked "guess".

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-WZ-01 | Settings › Wizards: introduction, list with search, module and status filters, create dialog (blank, or made from all or chosen sections of the layout) | Done, also for modules an administrator made; deleting such a module deletes its wizards and says so first. Every module has its one standard layout. Activity modules have no wizards (guess) | `modules/wizards/wizard-list.test.tsx` |
| P2-WZ-02 | Canvas: screens as boxes, one line to the next screen, by mouse or keyboard; a first-visit guide | Done; the way is one line without branches (guess) | `wizard-builder.test.tsx`, `draft.test.ts` |
| P2-WZ-03 | Screen: sections, one or two columns, fields once per wizard, at most 5 texts, step heading, tab order | Done. Record image, widget, query and custom button are shown but off | `packages/core/src/wizards/wizards.test.ts` |
| P2-WZ-04 | Checks before saving: start, unreachable or circular screens, dead ends, a save button, mandatory fields asked before every save, vanished fields, unique name | Done | `wizards.test.ts`, `server/wizards.int.test.ts` |
| P2-WZ-05 | Conditional rules: show fields, sections and texts, make mandatory, set a value, lock except for profiles; for create, edit or both | Done; a set value replaces the typed one while the condition holds (guess). Rows, files and multi-select lookups can be shown, made mandatory and locked, not set; a condition can ask for a linked record or the current user, but not for rows | `wizards.test.ts`, `wizard-form.test.tsx` |
| P2-WZ-06 | Buttons: link or save, visibility by profile and condition, shape and color, summary, message with field values | Done. E-mail and webhook follow a save through the workflow engine; actions on link buttons and custom actions are shown but off | `wizard-form.test.tsx`, `server/wizards.int.test.ts` |
| P2-WZ-07 | Using it: choice beside the form title for create and edit, steps, back without loss, drafts under Actions › Drafts | Done. A draft belongs to one person, at most 100 each (guess); switching off or deleting a wizard deletes its drafts after a warning (guess). A draft keeps rows, links and files; its files are not cleaned up while it exists, and only its writer can open them | `wizard-form.test.tsx`, `server/wizards.int.test.ts` |
| P2-WZ-08 | Saving goes through the record service like the standard form; the server recomputes the rules and accepts only what the way to the button asks; one save per form | Done | `server/wizards.int.test.ts` |
| P2-WZ-09 | Access per profile, default per profile for new records, copy (starts switched off), switch off, delete | Done; the defaults are a tab of the list (guess) | `wizard-list.test.tsx`, `server/wizards.int.test.ts` |

## Phase 2 — Kiosk Studio

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-KS-01 | Settings › Kiosk Studio: screens, decisions, loops, actions, places (home, record button, blueprint), test run, draft/publish, copy | Done. File inputs (up to 5 or bound module field limit, run-scoped ownership, equal-type write, `is_empty`/`is_not_empty` criteria), Function actions (standalone/button, argument mapping, optional "Wait for completion" with 10s limit and return value, where-used), and Lead Convert actions (optional deal and owner, duplicate rules, created contact/account/deal sources) are active. E-mail notification remains unavailable | `packages/core/src/kiosks/kiosks.test.ts`, `kiosks.int.test.ts`, `modules/kiosks/kiosks.test.tsx`, `e2e/custom-buttons.spec.ts` |

## Phase 2 — Translations

Observed: the settings page with its two tabs and its empty history. The rest follows the public
help; rows marked "guess" were neither seen nor documented.

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-TR-01 | Switch, languages, export of translated, untranslated or all names | Done. Only the languages the interface has (English and Turkish) are offered | `modules/settings-translations/translations-screen.test.tsx`, `service.int.test.ts` |
| P2-TR-02 | Import in one write; a bad, huge or foreign file changes nothing and names the line | Done. Text or zip, at most 20 MB, 255 characters a name | `packages/core/src/translations/file.test.ts` |
| P2-TR-03 | Import history of 60 days, with undo | Done. Undo keeps what a later import changed (guess) | `service.int.test.ts` |
| P2-TR-04 | Translated names of modules, layouts, sections, fields, picklist values and related lists | Done through one adapter, made modules included; stored values, rules and the API keep the original | `server/translations/names.test.ts`, `i18n/picklist-names.test.ts` |
| P2-TR-05 | Names that exist only in code: views, record page headings, line item columns, timeline sentences, tooltips; also list values in public web forms, portals and e-mail merge | Done in both languages; web forms and portals follow the visitor, a merged message the person who writes it. They cannot be changed on the Translations page, and a portal does not use the translations made there | `i18n/record-labels.test.ts`, `detail/timeline/record-timeline-history.test.tsx`, `external-portal/portal-i18n.test.tsx` |

## Phase 2 — Data administration

| ID | Behaviour | State | Evidence |
|---|---|---|---|
| P2-DA-01 | Data backup now or on a schedule, download for 7 days, log | Done for the Administrator profile: CSV of every module plus files, in parts of 1 GB. A notification instead of an e-mail; the start hour is a guess | `server/data-admin/backups.int.test.ts`, `data-admin/backup-schedule.test.ts` |
| P2-DA-02 | Storage of data, files and e-mail, by module and by user | Done. Junk and untouched records, limits and purchase are left out | `data-admin/stored-records.int.test.ts` |
| P2-DA-03 | Remove sample data | Done, stricter than the reference: changed or used sample records stay; count and confirmation | `data-admin/stored-records.int.test.ts` |
| P2-DA-04 | Admin tools: find unused items of seven features, delete them in bulk, deletion history | Done. Submission percentage, description and subject are not offered as criteria | `server/data-admin/admin-tools.int.test.ts`, `data-admin/unused.test.ts` |
| P2-DA-05 | Sandbox: copy of the configuration with sample or partial data, access list, rebuild, change set, deployment and its history | Done, ADR 0043 lists what is not copied or deployed. A deployment refuses the deletion of a module and items with files | `server/data-admin/sandbox.int.test.ts`, `server/data-admin/configuration-kinds.int.test.ts`, `e2e/sandbox.spec.ts` |
| P2-DA-06 | Copy customization to another organization with a key of 24 hours, at most three times | Done. The receiver deletes its own made modules first; its other configuration is replaced in one step | `server/data-admin/copy-customization.int.test.ts`, `copy-customization/package.test.ts`, `e2e/sandbox.spec.ts` |

## Phase 2 — Compliance settings

| ID | Behaviour | State | Evidence |
|---|---|---|---|
| P2-CO-01 | Compliance per organization and module, personal and sensitive fields, limits in exports, API and functions | Done. Data backups stay complete | `compliance/compliance.int.test.ts` |
| P2-CO-02 | Bases of processing, consent with link, public answer page and history, basis for many records at once | Done except sending the mail: no provider, the page gives the link to copy. Without consent editing, mail, calls, the API and exports can be stopped | `compliance/compliance.int.test.ts`, `server/ways-out.int.test.ts`, `app/privacy/privacy-page.int.test.ts` |
| P2-CO-03 | Requests of a person: see, correct, hand over, delete, stop processing; lock; section on the record | Done. ADR 0042 lists what stays after an erasure | `compliance/compliance.int.test.ts`, `modules/compliance/compliance.test.tsx` |
| P2-CO-04 | Health data: main switch, four restrictions, marks in the layout editor | Done. The restriction for other applications of the product has no effect: there is none | `compliance/compliance.int.test.ts`, `server/ways-out.int.test.ts` |
| P2-CO-05 | Field masking: fields, characters, profiles, exits, templates, eye with a note in the audit log | Done except columns of subforms. ADR 0053 lists every path and where a value can still be read | `server/masked-paths.int.test.ts`, `core/records/masked-fields.test.ts`, `field-masking-screen.test.tsx` |

## Phase 2 — Motivator

| ID | Behaviour | State | Evidence |
|---|---|---|---|
| P2-MO-01 | KPIs from records, targets for company, role, team and person, badges | Done; sums equal a report on the same records. Limits are guesses | `motivator/motivator.int.test.ts`, `modules/motivator/reports.int.test.ts` |
| P2-MO-02 | Games with rounds, points, scoreboard, trophies and top winners | Done | `motivator/motivator.int.test.ts`, `modules/motivator/motivator.test.tsx` |
| P2-MO-03 | TV channels: KPIs, leaderboards, targets and games in turn on a full screen, refreshed by itself | Done; needs a signed-in user. Forms and limits are guesses | `motivator/motivator.int.test.ts`, `modules/motivator/channel.test.tsx` |

## Phase 2 — Incentives

The screens were not observed; guesses are listed in [ADR 0045](adr/0045-incentives.md).

| ID | Behaviour | State | Evidence |
|---|---|---|---|
| P2-IN-01 | Plans in seven steps: per transaction or quota, total or products, four structures, calendar | Done. Shared commissions and foreign currencies are left out | `incentives/model.test.ts`, `modules/incentives/incentives.test.tsx` |
| P2-IN-02 | Exact calculation, once per sale, difference entries, clawback | Done | `incentives/calculate.test.ts`, `incentives/incentives.int.test.ts` |
| P2-IN-03 | Approval by users, roles and groups, payments, history | Done; payments are notes, no money moves | `incentives/incentives.int.test.ts` |
| P2-IN-04 | Own and team overview, trend, CSV | Done | `modules/incentives/incentives.test.tsx` |

## Phase 2 — Home pages, teamspaces, segmentation

Observed: the settings pages. The rest follows the public help; guesses are listed in
[ADR 0036](adr/0036-home-pages-teamspaces-segmentation.md).

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-HP-01 | Customize Home Page: list, switch, share, delete; at most 5 pages a role or profile | Done | `home-pages.int.test.ts`, `e2e/home-teamspace-segmentation.spec.ts` |
| P2-HP-02 | Builder with dashboard components, views, reports, kiosks, open activities, pipeline, text and links | Done. Widgets and agents show an empty tab: this CRM has none | `modules/home/home.test.tsx` |
| P2-HP-03 | Choice of page, own page with its components, return to the default | Done | `modules/home/home.test.tsx` |
| P2-HP-05 | Menu of the page: add component, reorder, full screen; refresh of all components | Done | `modules/home/home.test.tsx`, `e2e/list-dashboard-options.spec.ts` |
| P2-HP-04 | Numbers and lists follow the rights of the reader | Done | `lib/home-components.int.test.ts` |
| P2-TS-01 | Teamspace: create, folders, order, icon letters, administrator, accessible to everybody or chosen people | Done | `teamspaces.int.test.ts`, `teamspaces.test.tsx` |
| P2-TS-02 | Switcher in the side bar; the menu changes, rights do not | Done | `menu.test.ts`, `e2e/home-teamspace-segmentation.spec.ts` |
| P2-SG-01 | Segmentation by recency, frequency and monetary value: modules, conditions, fields, scale, automatic or manual scores, up to 8 labels | Done. The reference has no other model | `segmentation.test.ts` |
| P2-SG-02 | Publish, unpublish, count in the background, daily count, restart | Done | `segmentation.test.ts` (50,000 records), `persistence.int.test.ts` |
| P2-SG-03 | Segment section on the record page; label and scores in filters, sorting and views | Done | `segmentation.test.ts` |

## Phase 2 — Team selling and deal splits

Not observed; follows the public help. Guesses are listed in
[ADR 0049](adr/0049-team-selling-and-deal-splits.md).

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-DT-01 | Setup: get started, layouts, roles, splits, preferred team, off and on again without loss | Done | `team-selling-screen.test.tsx`, `records/fixture/deal-team.test.ts` |
| P2-DT-02 | Related list Deal Team: add, change, remove, preferred team | Done | `deal-team-card.test.tsx` |
| P2-DT-03 | Membership opens the deal and nothing else, and ends at once | Done | `lib/deal-team-access.int.test.ts` |
| P2-DT-04 | Revenue and overlay split, exact sums, role percentages | Done | `records/deal-team.test.ts` |
| P2-DT-05 | Forecasts by split; two ready-made reports | Done | `packages/core/src/forecasts/service.int.test.ts` |
| P2-DT-06 | Import, workflows, approvals and mail of a deal with a team; two servers at once | Done | `lib/deal-team-ways.int.test.ts`, `records/persistence/freshness.int.test.ts` |

## Phase 2 — Partners

The screens were not seen. The rows follow the public help; ADR 0047 names the guesses.

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-PR-01 | Modules Partner Companies, Partner Contacts, Deal Registrations; partner fields in Leads, Accounts and Deals | Done, also for existing organizations | `partners.test.ts`, `access-migration.int.test.ts` |
| P2-PR-02 | Programs without or with up to three tiers: requirements, periods, benefits, partners active or inactive | Done | `programs.int.test.ts`, `partners/model.test.ts` |
| P2-PR-03 | Where each partner stands; raise, lower or keep by hand, with history | Done. No automatic change of tiers | `programs.int.test.ts`, `partner-programs.test.tsx` |
| P2-PR-04 | Partner portal: a group for a program or a tier, five modules, fields hidden, readable or writable, invitations | Done, in the portal customers use. No made modules or fields | `partner-portal.int.test.ts`, `partner-programs.test.tsx` |
| P2-PR-05 | A partner sees records of its own company only | Done, decided in `portal-select.ts` | `partner-portal.int.test.ts` |
| P2-PR-06 | Deal registration: conflicts, reviewers, field mapping, approval into a deal, rejection with a reason | Done. Maps to Accounts and Deals only | `registrations.int.test.ts`, `registration-model.test.ts` |
| P2-PR-07 | Commissions by program, tier or company: plans, approval, payouts, clawback, totals per partner, and the own ones in the portal | Done with the engine of incentives. ADR 0057 names the guesses | `incentives/partners.int.test.ts`, `partner-portal.int.test.ts`, `partner-commissions.test.tsx`, `e2e/partner-commissions.spec.ts` |

## Phase 2 — Account-based marketing

Not observed; it follows the public help. Guesses and what is left out are listed in
[ADR 0050](adr/0050-account-based-marketing.md).

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-AB-01 | Setup: modules and fields, who takes part, switch off | Done. Conditions of entry on accounts only | `abm.test.ts`, `e2e/abm.spec.ts` |
| P2-AB-02 | Techniques: RFM, firmographics, engagement | Done. Website visits, surveys and social media have no source here | `abm.test.ts` |
| P2-AB-03 | Segments from labels, results, distribution, trend | Done. No static or nested segments, no suggestions | `abm.test.ts`, `modules/abm/abm.test.tsx` |
| P2-AB-04 | Members: filter, tags, tasks, contacts to a campaign, export | Done; 500 accounts at a time | `e2e/abm.spec.ts` |
| P2-AB-05 | Calculation in the background, daily, after a restart | Done | `abm.test.ts` (20,000 accounts), `persistence.int.test.ts` |
| P2-AB-06 | Labels on the account, in filters, sorting, reports and workflow conditions | Done | `modules/abm/reports.test.ts`, `e2e/abm.spec.ts` |
| P2-AB-07 | Menu at the top left switches between CRM and this page | Done | `organization-switcher.test.tsx` |
| P2-AB-08 | Enriched firmographics, suggested segments, journeys, voice of the customer | Planned | needs outside data or AI |

## Phase 2 — Sharing one record

Not tried against the reference beyond its dialog; the rest follows the public help. Guesses are listed
in [ADR 0054](adr/0054-record-sharing.md).

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-SH-01 | "Share" in the menu of a record: users, roles, groups or everybody, level, related lists, change, revoke | Done | `share-dialog.test.tsx`, `e2e/record-sharing.spec.ts` |
| P2-SH-02 | Access on every way to a record, for each level and recipient | Done | `lib/record-share-access.int.test.ts`, `fixture/record-shares.test.ts` |
| P2-SH-03 | Marks, two ready views, timeline, audit log, notice in the bell | Done | `e2e/record-sharing.spec.ts`, `lib/record-share-access.int.test.ts` |

## Phase 2 — What processes and functions did

Seen in the reference as pages; how the figures are formed follows the public help.

| # | Surface | State | Verification |
| --- | --- | --- | --- |
| P2-US-01 | Usage of blueprints: eight reports, periods, records by name for those who may open them, filters tab | Done. Erased persons are not counted; "active" is every record inside now | `blueprints/usage.int.test.ts`, `blueprint-list.test.tsx` |
| P2-US-02 | Analysis of review processes: status, fields, reasons, waiting time | Done. A record counts once per process with its latest review; up to 10 open reasons the administrator keeps, earlier decisions keep the names; fields and reasons are known from migration 0325 on | `approvals/usage.int.test.ts`, `item-detail-panel.test.tsx` |
| P2-US-03 | Analysis of functions: period, results, time chart, category, source | Done. Credits and the gallery are left out | `function-usage.int.test.ts` |
| P2-US-04 | The three pages in the browser | Done | `e2e/process-usage.spec.ts` |
