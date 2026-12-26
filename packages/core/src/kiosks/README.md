# Kiosks

Guided multi-screen flows (`kiosks`, `kiosk_places`, `kiosk_runs`) built from screens, decisions,
loops and actions.

## Elements and actions

- **File input (`type: "file"`)**: reuses the record file upload path (`uploadRecordFile`,
  `record_files`, `FilesInput`) with up to 5 files per input, or fewer when bound to a module
  file/image field. Each uploaded file is scoped to the uploading member and the active
  `kiosk_run_id`; the server re-checks ownership on screen submission and when an action writes the
  value into a file or image field of equal type. Open runs hold their chosen files from cleanup
  while active; unused files are removed by `sweepRecordFiles`. In criteria, file values support
  only `is_empty` and `is_not_empty`.
- **Function action (`kind: "function"`)**: runs an organization function of category `standalone`
  or `button` with mapped fixed values, kiosk references, or single-record sources. Only
  administrators connect or change function actions. Runs with the caller's identity, permissions,
  log (`source: "kiosk"`), and button limits; `kiosk_step_key` prevents duplicate execution on
  repeated requests. `wait` ("Wait for completion" / "Tamamlanmayı bekle") is off by default; when
  enabled, execution waits up to 10 seconds and exposes `function.<elementId>` to later elements.
  Deleted or disabled functions are reported before publishing and follow the failure path at run
  time. Where-used (`Functions.uses`) blocks deleting or recategorizing functions referenced by
  kiosks.
- **Convert action (`kind: "convert"`)**: converts a single `Leads` record (`current`, single-choice
  `records.<id>`, `created.<id>`, or a `Leads` loop item) through `RecordService.convertLead`
  (rights, field mapping, locks, approval locks, history, automation). Optional owner override and
  optional deal creation (`Deal_Name`, `Closing_Date`, `Stage`, optional `Pipeline`). Reuses unique
  email-matched contacts and unique company-matched accounts automatically, and takes the failure
  path when duplicates require a choice. Exposes `created.<id>_contact`, `created.<id>_account` and
  (when creating a deal) `created.<id>_deal` to later elements. Already-converted leads or callers
  without convert rights take the failure path when configured, or skip with a message otherwise.
- **Email notification**: remains unavailable because no mail provider is connected.

## Portability

Sandbox copy, change sets (`configuration/diff.ts`), and organization copy
(`copy-customization/package.ts`) track function references, module/field bindings, deal stage
values, owner UUIDs, and secret fixed function arguments inside kiosk definitions.
