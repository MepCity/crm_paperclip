# Configuration definition runtime

CRM records use the same connection (ADR 0020). `pnpm dev` on its embedded cluster gives
`crm_app` a login, keeps the password in `.data/crm-app-password` and passes
`CRM_DATABASE_URL` itself; an explicit value is used unchanged. With an external
`DATABASE_URL` the start fails until `CRM_DATABASE_URL` is set too.

Reports, dashboards and unverified organization addresses use the approved
Postgres definition adapter. Set `CRM_DATABASE_URL` to a dedicated
`crm_app` connection to the migrated application database. `DATABASE_URL` remains
the existing identity connection; it is never used as a fallback for these stores.
Do not place credentials in tracked files.

The first use checks runtime role, RLS, grants and installed table contracts.
A missing or unsafe connection fails closed with a recoverable UI error; no
memory store is substituted. The e2e runner supplies a restricted connection to
its disposable database. Normal migration/provisioning owns runtime roles;
browser requests never create roles, run migrations or modify grants.

Each server action resolves membership from the request's authenticated session
and organization slug. Core validation and admin authorization remain authoritative.
Effective customization metadata is shared with the record-service composition.
Reports run through RecordService with selected columns and filters, including
the existing record read guards. The editor retains the same idempotency key
for a retry until the draft changes. Editing uses the loaded definition revision.

A report has up to three group levels (a date or date-time field needs a period),
sum, average, minimum and maximum of number fields, one sort field, a folder name
and an optional chart. Unknown properties are refused, never silently dropped.
Builder layout is a bounded interpretation of documentation-based research:
the reference builder was not successfully observed. This is an open parity
question for QA/CTO, not a claim of observed builder parity.

The app no longer creates inactive assignment shells; assignment rules that act
are described in ADR 0013. Organization addresses stay unverified until a mail
provider can verify them, and nothing sends from them.

## Verification and review boundaries

The browser regression covers create/run/reopen/update and tenant isolation for
reports, assignment-rule reload/detail/list navigation, unverified-address reload
and duplicate conflicts. Component tests cover failed-draft retention, stable
retry keys, revision conflicts and nested-filter preservation. Runtime tests
check missing/unsafe connection failure without an identity-pool fallback.

QA must compare the observed entry dialogs against the research captures at the
same viewport. Report builder/save states were not observed in the reference;
review their documented functional interpretation separately. No live parity
claim or reference write authorization follows from these tests. The new write
wiring requires the existing non-Claude review and CTO approval before merge.
