# ADR 0029: Canvas, the page designer

Status: accepted, first version.

An administrator designs how the record page and the list of a module look, by dragging parts onto
a sheet, without code. Reference behaviour: section "Canvas" of the live comparison notes.

## 1. What is stored

A design is **data of our own shape**, never HTML, CSS text or script (`packages/core/src/canvas`).

- `canvas_designs`: kind (`detail`, `list`, `form`, `print`, `templates` or `home`), module, layout for detail, form and templates,
  style for list, name, on/off, `revision` and the `definition` (JSON).
- `canvas_versions`: every saved definition with who and when; the newest 50 are kept.
- `canvas_assignments`: which detail or form design a profile gets for a module and layout. No row means the
  standard page.
- `canvas_template_views`: the destination layouts and current mapping and style edits of a template.
- `canvas_ready`: one row per organization once its ready-made list designs have been added, so a
  deleted one does not come back.

Every table has row level security by organization.

A definition is `{ version, page, root, nodes, rules }`. `nodes` is a flat map of parts by id;
containers name their children, so an edit touches one entry and drawing 300 parts stays cheap.
Every save goes through one schema (`model.ts`): unknown keys are refused, every part hangs in the
tree exactly once, and sizes, depth, counts and bytes are limited.

**Styles come from a closed list** (font size, weight, colour, alignment, fill, border, corners,
shadow, spacing, size). A colour is `#rrggbb`, a size is a bounded number, everything else is a
word from a list. There is no field for an address, a class name or CSS text, so nothing outside
can be loaded and nothing can run. The renderer uses React style properties and builds the print
page rule from the selected paper, orientation and numeric margins.

Parts **flow** (rows, columns, grids, tabs) instead of standing at fixed pixels. The reference
also has free placing; with real values of unknown length, related lists of unknown height and the
narrow Split view, fixed pixels overlap. Flow also gives a sensible reading and keyboard order.

## 2. One renderer

`apps/web/src/modules/canvas/render` draws a definition. It knows containers, texts, lines, icons
and styles, and asks a set of `parts` for everything with data. The real record page passes parts
that are the standard page's own components (field row with inline edit, related list card, tag
row, status bar, timeline, header commands). The editor passes the same renderer sample values and
wraps it with selection and dragging, which are drawn in a layer above. A list draws the same
renderer once per row. So a design cannot look one way in the editor and another way in use.

The designed record page lives **inside** the standard record screen: record, permissions, layout
rules, approval, locking, Blueprint and saving stay where they are, and only the cards and the
frame are replaced. Approval and Blueprint bars are always shown above the design.

## 3. Rights

- Managing designs needs the profile permission for module customization, checked in the service.
- A viewer never receives the stored definition. The server cuts it down for them
  (`access.ts`): fields the viewer may not see, lists of modules they may not open and the names an
  administrator gave to parts and rules are removed; a container whose data is all gone goes with
  its title; a text that is just the name of a hidden field goes too.
- A rule whose condition reads a hidden field is not sent. What it would show or hide stays hidden
  for that viewer, always, so the outcome tells nothing about the value.
- A person who may design but may not see every field gets *sealed* parts in place of those they
  may not see. Sealed parts can be moved or removed; on save the server puts the stored ones back.
- Values, saving, buttons and transitions go through the existing services. A design only decides
  where something is drawn, never whether it is allowed.
- Known limit: a free text can say anything the administrator types. Only a text equal to the name
  of a hidden field is recognised.

## 4. When something disappears

| Gone | Real page | Editor |
|---|---|---|
| Field, related list, button | the part is not drawn, and an emptied container goes with it | a marked empty place that can be removed; saving still works |
| Field in a rule condition | the rule is ignored | the rule is marked |
| Layout or module | the assignment has no effect: standard page | the design stays listed and can be copied or exported |
| Profile | its assignment goes with it | |
| Design | the standard page or the plain list | |

A restored field appears again in its old place. A new reference to something unknown is refused.

## 5. Two administrators

A save names the revision it was made from. If the stored one is newer nothing is written; the
editor says who saved and offers to keep one's own work as a new design, open the other version,
or save over it on purpose. The other version then stays in the version history. Assignments are
saved with the assignment they were made from and are refused in the same way.

## 6. Always a way back

A person can switch between the designed and the standard page or form of a module; the choice is
remembered per person. If a design cannot be read, the standard page is shown.

## 7. Scope of the editor

The mobile designer remains unavailable. Canvas styles use the style panel and its design tokens.
Rules belong to one design and travel with its versions and exports. Design files and organization
configuration exports use their existing export workflows.

## Form and print views

Form designs are saved as drafts. Activation checks the editable required fields of the
layout before a profile can use the design. Each profile can have a form and a detail
design for the same layout. The desktop create, edit and clone pages place the existing
form controls on the Canvas. Fields later required by metadata or validation appear below
the design when needed. An edit leaves fields outside the design as they are, except what was changed
in the standard view before switching: that is saved and checked as well.

Print views are module-wide. Open the usual record or list print preview and choose
Standard or an active design. A record preview prints one record. A list preview uses up
to 100 selected records, or the current page when no records are selected. Paper,
orientation and margins are applied through the browser's print stylesheet. Label grids
use the selected sheet arrangement and draw cutting lines when enabled.

## Form templates and Home View

A form template uses a sample layout for fields. The layout picker uses the one layout per module
supported by CRM metadata. Automatic mapping requires the same field type. A match by label also
requires an unambiguous destination. A field without a match stays N/A. Each destination layout stores field mappings,
hidden elements, style differences, and a saved state. Publishing checks every destination and
writes ordinary form designs together. Profiles keep their assignments across publications.
Turning off a template suppresses its linked forms. Detaching a form gives it its own name and
keeps its current definition and assignments. Design files carry the reusable sheet. Organization
configuration transfers also carry mappings and links. Backups include the current designs,
mappings, audience and assignments in `Configuration/Canvas.json`.

Home designs share the Canvas editor and use the Home page menu and its remembered choice. The
audience controls who can choose the page. Each component still uses the viewer's own access to
the underlying data. Canvas Home pages are loaded through the existing Home read, and only that
page type loads the Canvas renderer. At viewport widths below 640 pixels the design stacks.
