# ADR 0041 — Data model view and interface components

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0029](0029-canvas-page-designer.md), [ADR 0035](0035-variables-queries-connections.md)

Two pages of the Developer Hub in Settings. "The reference" is the CRM this project follows.

## Data model

A map and a list of all modules with their fields and connections, at
`/settings/data-model?view=&focus=`, for `admin.moduleCustomization`.

- The model is read from the metadata of the organization each time the page opens and is not
  stored. It holds system and made modules, subforms, the modules between multi-select lookups and
  the related lists that no lookup explains.
- The map is SVG of our own: a layered layout, only what is in sight is drawn, and far out the boxes
  show names alone. Everything on it can be reached with the keyboard, and the list holds the same
  facts as a table.
- A box or a line opens details with links to the page where it is edited. The list of fields takes
  `?field=` for that.
- Guesses, because the reference shows only an empty page to us: the drawing downloads as SVG, the
  fields and the connections as CSV; the Turkish words of the map; what the address remembers.

## Interface components

The reference calls the page UI Builder: components of inputs, tables, lists and buttons that open
on records, in the menu or from a button. For administrators only (`requireFunctionAdmin`), asked by
the service at every call.

- **A sheet of the page designer (ADR 0029), not another designer.** A sheet has a third kind,
  `component`, which takes the layout parts of Canvas and one new part, `element` (input, query
  table, module list, button). Stage, layers, inspector, undo and keys are those of Canvas. The
  canvas of kiosks and wizards has fixed screens with one column and did not fit.
- **Data, never code.** A definition is JSON of a strict shape. `{{ search.value || 'all' }}` names
  values and nothing else: no calls, no operators but `||`, and only own properties of what the page
  put there. Values are drawn as text. An address must be http(s), and values inside it are encoded.
- **Queries** are the stored ones (ADR 0035). The browser names a query of the component and gives
  its parameters; the text stays on the server. The server checks the place, the button and the
  profile at every query and runs it with the rights of the person who looks.
- **Draft and published version** lie side by side. Publishing checks the definition, lists what
  changes, takes a note and keeps the last 30 versions. An old one comes back as a draft. Two people
  cannot write over each other (`revision`).
- **Places** (`ui_component_places`): records of a module and the menu, each with a title, profiles
  and a text or field for every variable. Custom buttons got the action `component`. Places in the
  menu join the web tabs in the layout and do not touch their table. A component in use cannot be
  deleted, and a new mandatory variable cannot be published past places without a value.
- Tables have row level security by organization; changes are written to the audit log
  (`ui_components`).

Left out, and said on the page: the code editor (HTML, CSS, JavaScript), messages between
components, kiosk screens, client scripts and portals. Code that people upload must never run in the
page of the app. Widgets with a locked frame are the place for it; such a widget can become one more
kind of `element` and one more source of a place.

Guesses: the parts offered and their settings, the actions of a button and their order, the starting
templates, cards at the end of a record page (the reference uses a related list), names of parts that
begin with a small letter, waiting 300 ms after a change, sample values while trying, and all limits
but the 30 versions.
