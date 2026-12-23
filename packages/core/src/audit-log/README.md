# Audit log and login history

- `audit_log`: one row for each finished change of a setting. The application can only read and add.
  `apiRoute` notes every successful settings request (`apps/web/src/server/audit-log`); server
  actions call `noteSettings` themselves. **A new settings area or server action must do the same.**
- Changes of records are not copied: `listAudit` joins them from the record history. Only the
  Administrator profile sees them, because the list has no per-record access check.
- Password reset links are the exception: the service itself writes their entries, in the transaction
  that creates or uses up the link.
- An entry that cannot be stored is logged and does not fail the change, which is already stored.
- `login_history`: one row for each sign-in attempt in every organization of the user. The address
  is empty unless `TRUST_PROXY` is set. Attempts for unknown addresses leave no row.
- Both lists need `admin.userManagement`.
