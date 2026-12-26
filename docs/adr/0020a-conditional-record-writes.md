# 0020a. Conditional record writes

Editors send the projected values they saw for the fields they update. The
record store compares them against the latest projection inside the synchronous
write in ADR 0020. Conflicts refuse the complete edit and return the visible
current values and audit fields. The next guarded attempt can resolve those
fields against the returned values. Returning to the editor retains the draft
and its original baseline. Two values with identical visible masks compare
as equal because the editor has no visibility into the difference.

Product lines and subforms merge by row ID. A concurrent edit to the same row
requires a choice, even when the changes are to different cells. The editor's
row order takes precedence and concurrent additions follow it. Derived cells
are excluded when comparing rows and the existing write rules calculate totals
from the merged result. The document discount compares the amount or percentage
according to its entry mode.

API clients can condition an update with `If-Unmodified-Since`. The check uses
the header's timestamp precision and runs in the same write. These checks
reuse the existing record store and require no migration.
