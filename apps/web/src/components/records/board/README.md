# Record board

`RecordBoard` accepts ordered columns, formatted header values, ordered card rows,
an optional toolbar slot, a creation callback, and an asynchronous move callback.
It never calls a record service. Build column labels, probabilities and totals
from service metadata and summaries in the caller, rather than duplicating them
in module definitions.

`onMove(id, fromKey, toKey)` resolves with `"moved"` (or `undefined`) on success
and `"cancelled"` for a dismissed transition dialog. Rejection and cancellation
restore the prior position silently. Same-column drops do nothing. Pending cards
cannot be moved again. Successful moves remain visible until incoming column data
acknowledges their destination; callers should refresh records and aggregates.
Header counts/totals always remain supplied values. Rows and icon links retain
keyboard access. The optional icon link uses the shared `laterModule` behavior.

`ModuleListScreen` shows the board of every module: `boardComponent` when the module has
rules of its own (Deals by stage), else `ModuleBoard`, which draws a saved Kanban view
by any picklist. `useSelectedKanbanView` remembers the chosen view per person and
module, `KanbanToolbar` chooses and changes the views, and `useBoardCards` loads the
cards of each column page by page with the conditions of the list; `listTogether` makes one
request of the columns that are read at the same moment. Records without a
value stand in the "Unaccounted" column. Without a saved view the settings open first;
cancelling them returns to the table. `cards[].locked` keeps a card in place,
`onShowMore` draws the control for the next cards, `selection` adds the checkboxes of
the mass actions and omitting `onCreate` hides the create control.

The filter panel, view strip and toolbar stay; only the table and its paging give way.
See "Presentations" in the list README for how the choice is kept.

Interim rules: empty columns contain no body text; the footer arrows fold and unfold
their column until the page is left; there are no keyboard move controls. Loading uses the shared `Skeleton`.

The `/dev/ui` gallery's `record-board` demo uses synthetic data and four columns.
Moves into Needs Analysis succeed; moves into Rejected move reject and roll back.

## Kanban settings dialog

`KanbanSettingsDialog` is controlled by `open` and unmounts its draft when closed.
Its local `KanbanViewInput` matches the service contract in MEP-545; replace the
local type with the service export when integrating. Supply option inventories
and the initial saved field order through props. The caller closes the dialog
after a successful `onSave`; `onCancel` closes it without saving. Demo:
`/dev/ui/kanban-settings`.

Source: `research/specs/deals-kanban-settings.md` on the approved research branch
(MEP-537), and the local `captures/m4k-settings/` reference image. The research
spec is awaiting its separate merge; reference images stay outside the repo.

Interim choices for unobserved interactions: single click or Enter/Space moves a
field, newly selected fields append, Available retains supplied order, search
uses an immediate case-insensitive substring match, and no field reordering or
count limit is invented. Empty search results leave the Available list empty.
Validation copy is local, tooltips explain documented grouping/sum purposes,
and Help is disabled because its destination is unknown. Option lists come only
from the caller; the demo uses observed values. `mode` identifies create/edit;
sharing controls are outside this issue's four-field props/service contract.

QA should compare the reference alongside the demo and check name/required
marker, grouping/info, aggregate/info, header style/required marker, list
headings/search, required Deal Name marker, dimmed overlay, and fixed Cancel/Save
footer. Transfer gestures, errors and tooltip wording remain interim.
