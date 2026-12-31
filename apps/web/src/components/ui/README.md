# UI Primitives

This directory contains the headless-first design system components, built on `react-aria-components` and Tailwind CSS.

## Rules for adding a new primitive

1. **One primitive, one file:** Use `kebab-case.tsx`. No barrel files (`index.ts`). Import components directly from their file (e.g., `import { Button } from "@/components/ui/button"`).
2. **Design strictly with tokens:** Do not use arbitrary colors or generic tailwind colors (`bg-red-500`). Use semantic tokens like `bg-primary`, `text-text-muted`, `border-border`.
3. **Headless first:** Use `react-aria-components` for interaction and accessibility. Define styles on the `className` directly using Tailwind and Aria data attributes (e.g., `data-hovered:`, `data-disabled:`).
4. **Test thoroughly:** Every primitive must have a `*.test.tsx` file checking keyboard interaction, variants, and accessible roles/labels. Component tests render through `@/test/render` to include the UI provider.
5. **Add a demo:** Create a `*.demo.tsx` file exhibiting all states and variants, and register it in `/dev/ui` (in `apps/web/src/app/dev/ui/demos.ts`).

## What NOT to do

- **No client-side dependencies that aren't strict UI utilities.**
- **Do not introduce heavy styling libraries** (e.g., styled-components, emotion). Tailwind + variables is enough.
- **Do not import from `@crm/core` in client components**, except for types or `@crm/core/errors`.

## Later-module controls

Starting from Module 2, controls visible on the reference screen whose function belongs to a later module (indicated by the `Module` column in the screen spec control inventory) are rendered in their reference location and look, but do nothing when interacted with.

### The `laterModule` prop

Controls support an optional prop:
```tsx
laterModule?: ModuleKey // "M3" … "M15" | "P2" | "P3"
```
Supported on: `Button`, `Checkbox`, `SplitButton` (each half independently via `laterModule` / `moreLaterModule`), `Link`, `MenuItem` (and `MenuAction`), and `Tab`.

### Observed behaviour

1. **Appearance identical to active state:** No `opacity-50`, no `cursor-not-allowed`. Color, size, typography, and icons remain identical to the active control. Hover and pressed visual states may match active controls.
2. **Click, Enter, and Space do nothing:** `onPress`, `onAction`, and `onSelectionChange` are never called; `href` navigation does not take place (URL does not change); menus, popovers, and dialogs do not open; tab selection does not change; no toast or message appears.
3. **Menu stays open:** When a later-module menu item is clicked, the menu remains open. Standard dismissal mechanisms (Escape and clicking outside) continue to close the menu.
4. **No description text:** No `title` attribute and no `Tooltip` are added.
5. **Accessible state:** The element carries `aria-disabled="true"` and `data-later-module="<key>"`. It can receive keyboard focus and renders the visible focus ring.
6. **No-op when omitted:** When `laterModule` is not passed, component rendering and behavior remain completely unchanged.

### When to use

Use `laterModule` whenever a control is visible in the reference CRM screen capture and the control inventory's `Module` column assigns its capability to a module subsequent to the current screen's module.

### Difference from `isDisabled`

- `isDisabled` conveys that a feature of the current module is temporarily unavailable or inapplicable in the current context. It visually disables the control (`opacity-50`, `cursor-not-allowed`), skips keyboard focus in menus/tabs, and removes interactivity.
- `laterModule` represents a control whose feature belongs to a future module. It retains the fully active visual appearance and keyboard focusability with `aria-disabled="true"`, but silently ignores activation attempts (without messages or tooltips).

## Entry field and language buttons

`EntryField` is the roomier field of pages with one short form (sign-in, sign-up, password
reset, customer portal). The browser owns its value, so what a password manager fills in before
the scripts load is kept. A password field brings its show/hide button and the Caps Lock notice.
`LanguageButtons` is a plain form that also works before the scripts load. Both use existing
tokens only.

## Filter panel primitives

`Disclosure` supplies a clipped, fully labelled keyboard-accessible heading with a
controlled or uncontrolled panel. The expand mark is an original filled triangle, with no
tooltip title, in `--color-text-strong`. Its `/dev/ui` demo includes open, closed and
disabled states. `TextField` has a `filter-search` variant (visually hidden label, measured
search height, a decorative magnifier, control border and placeholder tokens) and a
separate `placeholder` prop. Its `size` prop sets the width: `measured` (default) keeps the
167 px filter search width token, `fill` spans the container it sits in, which is what an
option panel that is wider than the filter row needs. Unchecked `Checkbox` boxes use the measured checkbox
size/border tokens; checked boxes retain the previous appearance. `align="first-line"`
keeps that box on the first line when a filter label wraps. Sources: list-views.md →
Visual layout → Filter content, Surface and line colors, Selected / disabled.
Vertical gaps, search-field width and end inset use the measured Filter content tokens.
Open question 17 records the uncaptured closed group and checked checkbox.

## Confirm dialog

`confirm-dialog.tsx` builds a measured confirmation alert on the shared modal
primitive. Props: `title`, `message`, `confirmLabel`, `cancelLabel`,
`tone` (`danger` | `default`), optional `busy`, optional `errorMessage`,
`onConfirm`, and optional controlled `isOpen` / `onOpenChange`. Escape and the
secondary button close; focus opens on the secondary button; both buttons
disable while `busy` or while an async `onConfirm` is pending. `errorMessage`
renders as form error text above the actions. Geometry follows
`record-detail.md` › Visual layout › Unsaved changes modal via
`--size-dialog-width`, `--size-confirm-dialog-*`, and `--radius-create-menu`.
Use inside `DialogTrigger` for trigger-driven flows, or pass `isOpen` for
page-owned delete confirmation.

### Interim

Destructive fill uses the shared `danger` button variant rather than the
sampled red gradient; hover and shadow parameters stay on the primitive
defaults because they are not measured for this modal.

## Token sources

Token regression expectations live next to the stylesheet in `apps/web/src/app/tokens.test.ts`.
This keeps measured color fixtures outside the component directory's no-literal scan.

Every token declared in `apps/web/src/app/tokens.css`, in file order, with the row it comes from. The
**Visual layout** section of a spec is the only source of token values (ADR 0003, §2). Rows are
quoted as `Region or element › Property › Value`; the colour and type summaries at the end of that
section are quoted as `Colour summary` and `Type summary`. Source rows are in `research/specs/app-shell.md`
and `research/specs/list-views.md`; fitted type values come from `research/specs/typography.md`,
Recommendation and Variable-weight stem check. A list row is quoted by its element name. Detail and form
specs are not incorporated yet.

`Status` is `from spec` when the value is measured in that row, `derived from spec` when it is that
measurement with a fixed box part taken off (a 1 px border or a line-box inset), `lead decision`
when no spec row states the box and the domain lead set it in issue review, `Interim` when the
reference state was never captured, and `not yet measured` when the specs do not measure it yet —
those tokens keep the value they had in the skeleton and must not be invented.
`existing value` records a token already in use where the table does not yet cite a measured row. A `lead decision`
cell names the issue and the review item so the box can be re-checked when the spec measures it.
Hex digits are lower-case in `tokens.css` and upper-case in the spec; compare them
case-insensitively. Sizes are quoted in CSS px, and type sizes keep the `rem` of `tokens.css` with
the measured px in brackets.

`/dev/ui` renders every token in the `tokens` demo, where the value shown next to each sample is
read from the cascade with `getComputedStyle`, so it is never a second copy of the number.

The Value column quotes hex digits and pixel values as documentation. They are not code: no `.ts`
or `.tsx` file in this directory contains a colour literal or an arbitrary Tailwind value, which is
what the "no colour constants" rule forbids.

| Token | Value | Spec file and Visual layout row | Status |
| --- | --- | --- | --- |
| `--size-task-title` | `20px` | Task title | measured |
| `--size-import-upload-width` | `800px` | Import upload width | measured |
| `--size-import-drop-height` | `255px` | Import drop height | measured |
| `--size-import-step-height` | `32px` | Import step height | measured |
| `--size-import-step-arrow` | `12px` | Import step arrow | measured |
| `--size-report-create-dialog` | `620px` | Report create dialog | measured |
| `--size-report-primary-select` | `280px` | Report primary select | measured |
| `--size-report-settings-width` | `290px` | Report settings width | measured |
| `--size-report-preview-heading` | `12px` | Report preview heading | measured |
| `--color-import-step-active` | `#fffaeb` | Import step active | measured |
| `--color-import-step-idle` | `#edf2f8` | Import step idle | measured |
| `--color-import-step-dot` | `#838b9a` | Import step dot | measured |
| `--color-import-browse-background` | `#eff6ff` | Import browse background | measured |
| `--color-import-browse-border` | `#9bbbe5` | Import browse border | measured |
| `--color-task-record-blue` | `#235ca8` | Task record blue | measured |
| `--duration-dialog-slide` | `400ms` | Shared overlays and controls §1, dialog slide | from spec |
| `--duration-side-panel-slide` | `300ms` | Shared overlays and controls §1, right-side panel slide | from spec |
| `--duration-dialog-backdrop` | `150ms` | Shared overlays and controls §1, backdrop fade | from spec |
| `--duration-menu-open` | `100ms` | Shared overlays and controls §2, menu opening | from spec |
| `--duration-tooltip` | `400ms` | Shared overlays and controls §3, tooltip fade and slide | from spec |
| `--ease-tooltip` | `cubic-bezier(0.19, 1, 0.22, 1)` | Shared overlays and controls §3, tooltip easing | from spec |
| `--size-tooltip-slide` | `var(--space-1)` | Tooltip travel uses the existing 4 px spacing token | assumption |
| `--duration-control-focus` | `300ms` | Shared overlays and controls §4, focus border and glow | from spec |
| `--duration-checkbox-tick` | `100ms` | Shared overlays and controls §4, checkbox tick | from spec |
| `--duration-switch-knob` | `200ms` | Shared overlays and controls §4, switch knob | from spec |
| `--duration-record-tab-slide` | `300ms` | Shared overlays and controls §4, selected tab slide | from spec |
| `--duration-skeleton-shimmer` | `1500ms` | Shared overlays and controls §5, skeleton shimmer | from spec |
| `--color-skeleton-shimmer` | `rgb(255 255 255 / 0.65)` | Translucent highlight over the existing placeholder background | assumption |
| `--color-bg` | `#eef1f9` | app-shell.md › Main content › Bounds and page surface › "Leads `#EEF1F9`"; list-views.md › Leads content canvas › "pale blue-gray `#EEF1F9`"; Surface and line colors › "Main canvas `#EEF1F9`" | from spec |
| `--color-surface` | `#ffffff` | app-shell.md › Colour summary › "`#FFFFFF` › Top bar, Home main surface, utility strip, menu, active text approx."; list-views.md › Surface and line colors › "cards `#FFFFFF`"; Records table › "white `#FFFFFF`"; Table footer › "white" | from spec |
| `--color-text` | `#313949` | app-shell.md › Colour summary › "`#313949` › Page title/menu text approx.; search dimmer source colour"; list-views.md › Text roles › "toolbar labels about 14 px medium `#313949`"; "ordinary cells about 14 px regular `#313949`" | from spec |
| `--color-text-muted` | `#616e88` | app-shell.md › Colour summary › "`#616E88` › Top-bar line icons, approx." | from spec |
| `--color-text-placeholder` | `#8c91ab` | app-shell.md › Colour summary › "`#8C91AB` › Global search placeholder, approx."; list-views.md › Text roles › "Placeholder and subdued text `#8C91AB`" | from spec |
| `--color-border` | `#ced0e1` | app-shell.md › Colour summary › "`#CED0E1` › More Actions menu edge and dividers" | from spec |
| `--color-primary` | `#5464f2` | app-shell.md › Colour summary › "`#5464F2` › Sales folder icon, quick-create border, and open search outline"; list-views.md › Selected / disabled › "glyph `#5464F2`" | from spec |
| `--color-list-row-hover-activities` | `#f5f7fc` | activities.md › Difference table — Activities lists › row 31 "`#F5F7FC`, with highlighted link `#5464F2`" | from spec |
| `--color-primary-text` | `#ffffff` | list-views.md › Create and action buttons › "white `#FFFFFF` label" | from spec |
| `--color-primary-hover` | `#1d4ed8` | No hover state was captured. The list spec does not measure a primary hover either | not yet measured |
| `--color-primary-pressed` | `#1e40af` | No pressed state was captured. The list spec does not measure a primary pressed state either | not yet measured |
| `--color-primary-subtle` | `#f0f1ff` | app-shell.md › Colour summary › "`#F0F1FF` › Quick-create button interior"; list-views.md › Selected / disabled › "with fill `#F0F1FF`" | from spec |
| `--color-danger` | `#b91c1c` | No destructive state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-danger-text` | `#ffffff` | No destructive state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-danger-hover` | `#991b1b` | No destructive state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-danger-pressed` | `#7f1d1d` | No destructive state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-success` | `#047857` | No success state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-success-text` | `#ffffff` | No success state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-success-hover` | `#065f46` | No success state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-success-pressed` | `#064e3b` | No success state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-warning` | `#92400e` | No warning state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-warning-text` | `#ffffff` | No warning state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-warning-hover` | `#78350f` | No warning state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-warning-pressed` | `#652b0d` | No warning state in the app shell spec. The list spec does not measure one either | not yet measured |
| `--color-surface-hover` | `#f0f4fc` | app-shell.md › Colour summary › "`#F0F4FC` › Highlighted More Actions row"; list-views.md › Selected / disabled › "highlighted settings-menu row 250 × 30 px with fill `#F0F4FC`" | from spec |
| `--color-surface-pressed` | `#e5e7eb` | No pressed surface was captured. The list spec does not measure a pressed surface either | not yet measured |
| `--color-focus-ring` | `#5464f2` | app-shell.md › Global search input › Footprint › "Blue `#5464F2` outline is visible" | from spec |
| `--color-overlay` | `#313949` | app-shell.md › Global search dimmer › Area and colour › "`#313949` at approx. 50% opacity" | from spec |
| `--color-board-header` | `#d9f4f7` | Record board › board header | existing value |
| `--color-board-header-rule` | `#96d0d0` | Record board › board header rule | existing value |
| `--color-board-count` | `#bde4e7` | Record board › board count | existing value |
| `--color-intro-illustration-backdrop` | `#edf0f4` | Module introduction › intro illustration backdrop | existing value |
| `--color-date-picker-outside` | `#6b7487` | Form controls › date picker outside | existing value |
| `--color-rail-surface` | `#223458` | app-shell.md › Colour summary › "`#223458` › Rail surface and empty local Search interior" | from spec |
| `--color-rail-surface-raised` | `#374d7f` | app-shell.md › Colour summary › "`#374D7F` › Open teamspace overflow trigger" | from spec |
| `--color-rail-border` | `#505d81` | app-shell.md › Colour summary › "`#505D81` › Rail divider and local Search border" | from spec |
| `--color-rail-text` | `#c2cbde` | app-shell.md › Colour summary › "`#C2CBDE` › Rail labels and chevrons, approx."; also Rail/group heading › "`#C2CBDE` approx." | from spec |
| `--color-rail-danger` | `#ffb0b0` | Small calendar on the rail › weekend days | ours: readable red on `--color-rail-surface` |
| `--color-rail-icon` | `#7d8aa7` | app-shell.md › Colour summary › "`#7D8AA7` › Unselected nested-link icon" | from spec |
| `--color-rail-placeholder` | `#7a859b` | app-shell.md › Colour summary › "`#7A859B` › Local Search placeholder, approx." | from spec |
| `--color-rail-scrollbar` | `#aaaaaa` | app-shell.md › Colour summary › "`#AAAAAA` › Visible rail scrollbar thumb in Leads" | from spec |
| `--color-rail-item-active` | `#31446f` | app-shell.md › Colour summary › "`#31446F` › Active Home/Leads row" | from spec |
| `--color-rail-item-active-text` | `#ffffff` | app-shell.md › Rail/active row › Box, fill, text, indicator › "`#FFFFFF` approx. 15 px semibold" | from spec |
| `--color-topbar-surface` | `#ffffff` | app-shell.md › Top bar › Bounds and surface › "50 high; `#FFFFFF`" | from spec |
| `--color-topbar-border` | `#dcdbee` | app-shell.md › Colour summary › "`#DCDBEE` › Top-bar lower rule" | from spec |
| `--color-menu-surface` | `#ffffff` | app-shell.md › Teamspace More Actions menu › Surface, edge, corners, shadow › "`#FFFFFF` fill" | from spec |
| `--color-menu-icon` | `#adb0b6` | list-views.md › Column options menu › "icon glyphs `#ADB0B6`" | from spec |
| `--color-utility-border` | `#c5c4d3` | app-shell.md › Colour summary › "`#C5C4D3` › Utility-strip cell rules" | from spec |
| `--color-utility-help` | `#7875e6` | app-shell.md › Colour summary › "`#7875E6` › Help utility cell" | from spec |
| `--color-monogram` | `#00b96f` | app-shell.md › Colour summary › "`#00B96F` › Teamspace monogram block" | from spec |
| `--color-avatar` | `#dbdfe8` | app-shell.md › Colour summary › "`#DBDFE8` › Avatar disk" | from spec |
| `--color-accent-blue` | `#5a78ff` | app-shell.md › Colour summary › "`#5A78FF` › Functional accent colours in pinned-link icons; replace with original drawn icons" | from spec |
| `--color-accent-orange` | `#ff7621` | app-shell.md › Colour summary › "`#FF7621` › Functional accent colours in pinned-link icons" | from spec |
| `--color-accent-pink` | `#ee3275` | app-shell.md › Colour summary › "`#EE3275` › Functional accent colours in pinned-link icons" | from spec |
| `--color-accent-purple` | `#a247ea` | app-shell.md › Colour summary › "`#A247EA` › Functional accent colours in pinned-link icons" | from spec |
| `--color-accent-amber` | `#f18e0a` | app-shell.md › Colour summary › "`#F18E0A` › Functional accent colours in pinned-link icons" | from spec |
| `--color-accent-yellow` | `#e7b910` | app-shell.md › Colour summary › "`#E7B910` › Functional accent colours in pinned-link icons" | from spec |
| `--color-panel-border` | `#dcdbee` | list-views.md › Surface and line colors › "panel and table outline 1 px `#DCDBEE`"; Table header and rows › "2 px `#DCDBEE` bottom border" and "1 px `#DCDBEE` divider on its right edge"; Table footer › "two 1 px `#DCDBEE` lines" | from spec |
| `--color-settings-description` | `#434d5f` | Settings description | measured |
| `--color-settings-storage-notice` | `#fff8df` | Settings storage notice | measured |
| `--color-settings-help-flag-text` | `#211303` | Settings help flag text | measured |
| `--color-settings-illustration-blob` | `#eff1f5` | Settings illustration blob | measured |
| `--color-settings-nav-border` | `#dce3ef` | Settings layout and navigation › settings nav border | existing value |
| `--color-settings-nav-text` | `#313949` | Settings layout and navigation › settings nav text | existing value |
| `--color-settings-nav-active` | `#f0f4fc` | Settings layout and navigation › settings nav active | existing value |
| `--color-settings-nav-pill` | `#eef2f8` | Settings layout and navigation › settings nav pill | existing value |
| `--color-settings-api-band` | `#edf4ff` | Settings api band | measured |
| `--color-settings-api-meter` | `#e6e9ef` | Settings api meter | measured |
| `--color-settings-api-used` | `#8f86da` | Settings api used | measured |
| `--color-row-separator` | `#edf0f4` | list-views.md › Surface and line colors › "horizontal row separators 1 px `#EDF0F4`"; Table header and rows › "1 px `#EDF0F4` separator" | from spec |
| `--color-control-border` | `#c5c4d3` | list-views.md › Surface and line colors › "filter search outline and unchecked checkbox border `#C5C4D3`"; Selected / disabled › "2 px `#C5C4D3` border" | from spec |
| `--color-button-border` | `#d5d8e9` | list-views.md › Create and action buttons › "1 px `#D5D8E9` border" | from spec |
| `--color-button-gradient-start` | `#fefefe` | list-views.md › Create and action buttons › "light vertical gradient fill from `#FEFEFE` at top" | from spec |
| `--color-button-gradient-end` | `#f2f1f8` | list-views.md › Create and action buttons › "to `#F2F1F8` at bottom" | from spec |
| `--color-selection-button-gradient-start` | `#fdfdfe` | list-views.md › Selection toolbar › "light vertical gradient" on the four record-action buttons | from spec |
| `--color-selection-button-gradient-end` | `#f3f2f8` | list-views.md › Selection toolbar › "light vertical gradient" on the four record-action buttons | from spec |
| `--color-primary-gradient-start` | `#5767f6` | list-views.md › Create and action buttons › "vertical gradient `#5767F6` at top" | from spec |
| `--color-primary-gradient-end` | `#154ec5` | list-views.md › Create and action buttons › "to `#154EC5` at bottom" | from spec |
| `--color-primary-divider` | `#c3c8f4` | list-views.md › Create and action buttons › "1 px `#C3C8F4` divider" | from spec |
| `--color-primary-disabled` | `#adb3ee` | list-views.md › Sort popover › "flat `#ADB3EE` fill" | from spec |
| `--color-popover-sort-border` | `#ced0e1` | list-views.md › Sort popover › "1 px `#CED0E1` border" | from spec |
| `--color-surface-selected` | `#f0f4fc` | list-views.md › Header and tab strip › "with 6 px corners and `#F0F4FC` fill" | from spec |
| `--color-surface-active` | `#edf0f9` | list-views.md › Selected / disabled › "Active Filter button 69.5 × 27 px with fill `#EDF0F9`" | from spec |
| `--color-list-filter-toggle-icon` | `#616e88` | list-views.md › View type switcher › glyph color "#616E88" | from spec |
| `--color-text-strong` | `#202123` | list-views.md › Text roles › "column headers about 14 px medium `#202123`" | from spec |
| `--color-text-disabled` | `#b5b8be` | list-views.md › Text roles › "disabled pagination text/icon about `#B5B8BE`"; Selected / disabled › "Disabled pagination arrows about `#B5B8BE`" | from spec |
| `--color-text-empty` | `#8b9ab9` | list-views.md › Empty view › "message in #8B9AB9"; record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › All Modules and All Sources placeholders `#8B9AB9` | from spec |
| `--color-detail-timeline-filter-surface` | `#f9faff` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "fill `#F9FAFF`"; Event track › date badge and icon fill | from spec |
| `--color-detail-timeline-muted-border` | `#d6d6e3` | record-detail.md › Layout › Visual layout › Timeline › Event track › badge border, connector, icon border | from spec |
| `--color-detail-timeline-badge-text` | `#434d5f` | record-detail.md › Layout › Visual layout › Timeline › Event track › "badge date ink `#434D5F`" | from spec |
| `--color-detail-timeline-caret-placeholder` | `#a0a8b8` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › Modules/Sources caret | from spec |
| `--color-detail-timeline-caret-value` | `#838892` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › Users/Time caret | from spec |
| `--color-form-portrait` | `#b2b2b2` | record-detail.md › Layout › Visual layout › Create/edit form › Form surface and Lead Image › "drawn in gray `#B2B2B2`" | from spec |
| `--color-form-field-group-border` | `#797883` | MEP-172 interim › create/edit form Address field group border | from spec |
| `--color-print-product-note` | `#666666` | Print product note | measured |
| `--font-sans` | `"Figtree", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif` | typography.md › Recommendation › Adopted Figtree; board selection (MEP-66, 2026-10-04) | from spec |
| `--font-mono` | system stack | No monospaced text in the app shell spec | not yet measured |
| `--font-weight-normal` | `400` | app-shell.md › Type summary › "regular" (Rail fixed link, Rail child link, Rail Search placeholder, Top-bar search placeholder, Menu item, Utility label); list-views.md › Text roles › "ordinary cells about 14 px regular"; typography.md › List and detail text roles › Table column header, Table cell value, Footer fixed label, Create form field label, Sort dialog heading, List menu item; Weight classes › Regular | from spec |
| `--font-weight-semibold` | `510` | typography.md › Variable-weight stem check › `wght` 510, stem 1.69 CSS px; Recommendation › shell semibold roles; List and detail text roles › List toolbar Filter / Sort, List primary button; Weight classes › Semibold | from spec |
| `--font-weight-bold` | `650` | typography.md › List and detail text roles › List view tab; Weight classes › Bold headings (640–660) | from spec |
| `--text-2xs` | `0.53125rem` (8.5px) | typography.md › Recommendation › Utility label › 8.5px / 400 | from spec |
| `--text-xs` | `0.71875rem` (11.5px) | typography.md › Recommendation › Help utility label › 11.5px / 510 | from spec |
| `--text-sm` | `0.84375rem` (13.5px) | typography.md › Recommendation › Top-bar search placeholder › 13.5px / 400; List and detail text roles › List view tab, Sort dialog field selector value, order selector option, footer buttons (13.5px) | from spec |
| `--text-md` | `0.90625rem` (14.5px) | typography.md › Recommendation › Rail fixed / active / child link, Group heading, Rail Search placeholder, Menu item › 14.5px; List and detail text roles › List toolbar Filter / Sort, List primary button, Sort dialog heading, List menu item, Table column header, Table cell value, Footer fixed label, Create form field label (14.5px; measured 14px roles map to this token by CTO decision) | from spec |
| `--text-base` | `1rem` (16px, provisional) | typography.md › Recommendation › Product selector, Teamspace selector › 16px (provisional); generic selector text could not be measured | from spec |
| `--text-lg` | `0.96875rem` (15.5px) | typography.md › List and detail text roles › Size classes › 15.5px | from spec |
| `--text-xl` | `1.15625rem` (18.5px) | typography.md › Recommendation › Page title › 18.5px / 510 | from spec |
| `--text-2xl` | `1.28125rem` (20.5px) | typography.md › List and detail text roles › Size classes › 20.5–21.0px | from spec |
| `--text-3xl` | `1.875rem` (30px) | No measured 30 px style. The list spec does not measure a 30 px style either | not yet measured |
| `--text-control` | `0.875rem` | Form controls › control | existing value |
| `--text-board-total` | `0.9375rem` | Record board › board total | existing value |
| `--text-intro-title` | `1.25rem` | Module introduction › intro title | existing value |
| `--font-weight-board-heading` | `500` | Record board › weight board heading | existing value |
| `--size-board-header-rule` | `4px` | Record board › board header rule | existing value |
| `--size-board-card-line` | `22px` | Record board › board card line | existing value |
| `--size-board-plus` | `18px` | Record board › board plus | existing value |
| `--size-board-footer` | `40px` | Record board › board footer | existing value |
| `--size-native-select-row` | `32px` | Form controls › native select row | existing value |
| `--size-native-select-caret` | `8px` | Form controls › native select caret | existing value |
| `--size-native-select-picker-inset` | `4px` | Form controls › native select picker inset | existing value |
| `--size-native-select-picker-max-height` | `300px` | Form controls › native select picker max height | existing value |
| `--size-date-picker-cell` | `32px` | Form controls › date picker cell | existing value |
| `--size-date-picker-inset` | `12px` | Form controls › date picker inset | existing value |
| `--size-intro-margin` | `12px` | Module introduction › intro margin | existing value |
| `--size-intro-illustration` | `150px` | Module introduction › intro illustration | existing value |
| `--size-intro-caption-width` | `38ch` | Module introduction › intro caption width | existing value |
| `--radius-native-select` | `4px` | Form controls › native select | existing value |
| `--radius-sm` | `0.125rem` (2px) | list-views.md › Selected / disabled › "Unselected checkboxes about 15 × 15 px with 2 px `#C5C4D3` border and 2–3 px radius". The token keeps the 2 px end of that range | from spec |
| `--radius-md` | `0.375rem` (6px) | app-shell.md › Rail/active row › "approx. 6 px radius"; the same radius is measured on Rail/local Search, Top bar/right controls (quick create), Teamspace More Actions menu and its highlighted row, Top bar/global search, and Global search panel; list-views.md › Header and tab strip › "6 px corners"; Filter panel, Records table, Create and action buttons, View options popover, Create More / Actions menus, View Settings popover and Sort popover use the same 6 px corners | from spec |
| `--radius-lg` | `0.5rem` (8px) | list-views.md › View edit form › "8 px corners" | from spec |
| `--radius-xl` | `1rem` (16px) | list-views.md › Manage Columns dialog › "about 16 px corners" | from spec |
| `--radius-full` | `9999px` | app-shell.md › Top bar/right controls › Order, sizing, spacing › "Avatar is about 30 x 30 circular" | from spec |
| `--radius-form-control` | `5px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › "5 px corners" | from spec |
| `--radius-form-field-group` | `10px` | MEP-172 / MEP-174 › Address field group frame corner radius | from spec |
| `--radius-create-menu` | `4px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Popover panel › "4 px bottom corners". Only the lower corners are measured; the panel keeps square top corners where it meets the top bar | from spec |
| `--radius-create-menu-search` | `4px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Search box › "1 px focus border `#5464F2`, 4 px corners". The shared `filter-search` variant keeps its 6 px corners on list filters | from spec |
| `--shadow-sm` | `0 1px 2px 0 rgba(0, 0, 0, 0.05)` | app-shell.md › Bottom utility strip › "exact blur parameters are **not measurable from capture**"; Teamspace More Actions menu › "blur/spread and opacity are **not measurable from capture**". The list spec only says "soft shadow" on the view-options, actions and settings popovers, so it does not measure blur, spread or opacity either | not yet measured |
| `--shadow-md` | `0 4px 6px -1px rgba(0, 0, 0, 0.1)` | Same shell rows, and the list spec does not measure shadow parameters either | not yet measured |
| `--shadow-lg` | `0 10px 15px -3px rgba(0, 0, 0, 0.1)` | Same shell rows, and the list spec does not measure shadow parameters either | not yet measured |
| `--shadow-create-menu-focus` | `0 0 15px rgba(84, 100, 242, 0.35)` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Search box › "Focused halo fades over approx. 7.5 px (top halo y 82.5–90)". A shadow with no spread fades out over about half its blur radius, so the blur is twice the measured fade; the halo colour is the measured 1 px focus edge `#5464F2` and its opacity is not measurable from capture | derived from spec |
| `--space-1` | `0.25rem` (4px) | Generic scale; the measured gaps carry their own `--size-*` token below | not yet measured |
| `--space-2` | `0.5rem` (8px) | Generic scale; the measured gaps carry their own `--size-*` token below | not yet measured |
| `--space-3` | `0.75rem` (12px) | Generic scale; the measured gaps carry their own `--size-*` token below | not yet measured |
| `--space-4` | `1rem` (16px) | Generic scale; the measured gaps carry their own `--size-*` token below | not yet measured |
| `--space-6` | `1.5rem` (24px) | Generic scale; the measured gaps carry their own `--size-*` token below | not yet measured |
| `--space-8` | `2rem` (32px) | Generic scale; the measured gaps carry their own `--size-*` token below | not yet measured |
| `--size-rail-width` | `302px` | Shell navigation default width | from spec |
| `--size-topbar-height` | `50px` | app-shell.md › Top bar › Bounds and surface › "x 320-1470, y 0-50; 50 high"; list-views.md › Header and tab strip › "Header about 50 px high" | from spec |
| `--size-utility-strip-height` | `28px` | app-shell.md › Bottom utility strip › Bounds, surface, and elevation › "x 0-1470, y 807-835; 28 high" | from spec |
| `--size-topbar-title-inset` | `16px` | app-shell.md › Top bar/page title › Position and type › "left x 336 (16 px from content edge)" | from spec |
| `--size-settings-nav-width` | `240px` | Settings layout and navigation › settings nav width | existing value |
| `--size-settings-nav-mobile-max` | `40dvh` | Settings layout and navigation › settings nav mobile max | existing value |
| `--size-settings-nav-head` | `48px` | Settings layout and navigation › settings nav head | existing value |
| `--size-settings-nav-search-width` | `224px` | Settings layout and navigation › settings nav search width | existing value |
| `--size-settings-nav-search-height` | `32px` | Settings layout and navigation › settings nav search height | existing value |
| `--size-settings-nav-group` | `32px` | Settings layout and navigation › settings nav group | existing value |
| `--size-settings-nav-group-icon` | `18px` | Settings layout and navigation › settings nav group icon | existing value |
| `--size-settings-nav-link` | `30px` | Settings layout and navigation › settings nav link | existing value |
| `--size-settings-nav-link-width` | `220px` | Settings layout and navigation › settings nav link width | existing value |
| `--size-settings-nav-link-inset` | `10px` | Settings layout and navigation › settings nav link inset | existing value |
| `--size-settings-nav-link-padding` | `32px` | Settings layout and navigation › settings nav link padding | existing value |
| `--size-settings-nav-pill-padding` | `15px` | Settings layout and navigation › settings nav pill padding | existing value |
| `--size-settings-frame-gap` | `16px` | Settings layout and navigation › settings frame gap | existing value |
| `--size-settings-frame-top` | `18px` | Settings layout and navigation › settings frame top | existing value |
| `--size-settings-page-inset` | `30px` | Settings layout and navigation › settings page inset | existing value |
| `--size-settings-tab-row` | `42px` | Settings layout and navigation › settings tab row | existing value |
| `--size-settings-tab-marker` | `3px` | Settings layout and navigation › settings tab marker | existing value |
| `--space-module-subtab-top` | `26px` | Module subtab top | measured |
| `--space-module-subtab-controls` | `20px` | Module subtab controls | measured |
| `--text-module-subtab-title` | `18px` | Module subtab title | measured |
| `--size-web-tabs-copy` | `880px` | Web tabs copy | measured |
| `--size-web-tabs-empty-row` | `48px` | Web tabs empty row | measured |
| `--size-global-set-usage` | `250px` | Global set usage | measured |
| `--size-global-set-avatar` | `32px` | Global set avatar | measured |
| `--size-masking-switch-width` | `var(--size-switch-width)` | Masking switch width | measured |
| `--size-masking-switch-height` | `var(--size-switch-height)` | Masking switch height | measured |
| `--size-team-selling-illustration-width` | `350px` | Team selling illustration width | measured |
| `--size-team-selling-illustration-height` | `230px` | Team selling illustration height | measured |
| `--size-team-selling-copy` | `610px` | Team selling copy | measured |
| `--size-settings-table-row` | `40px` | Settings layout and navigation › settings table row | existing value |
| `--size-settings-modules-row` | `52px` | Settings modules row | measured |
| `--size-settings-switch-width` | `28px` | Settings switch width | measured |
| `--size-settings-switch-height` | `16px` | Settings switch height | measured |
| `--size-settings-module-icon` | `32px` | Settings module icon | measured |
| `--text-settings-module-name` | `14px` | Settings module name | measured |
| `--size-settings-table-divider` | `1px` | Settings layout and navigation › settings table divider | existing value |
| `--size-settings-filter-caret-width` | `8px` | Settings filter caret width | measured |
| `--size-settings-filter-caret-height` | `5px` | Settings filter caret height | measured |
| `--size-settings-search-width` | `218px` | Settings search width | measured |
| `--size-settings-cpq-search-width` | `300px` | Settings cpq search width | measured |
| `--size-settings-api-view-width` | `34px` | Settings api view width | measured |
| `--size-settings-api-meter-height` | `33px` | Settings api meter height | measured |
| `--size-settings-api-avatar` | `75px` | Settings api avatar | measured |
| `--size-settings-connections-sidebar` | `260px` | Settings connections sidebar | measured |
| `--size-settings-connections-row` | `33px` | Settings connections row | measured |
| `--size-settings-connection-card-width` | `245px` | Settings connection card width | measured |
| `--size-settings-connection-card-height` | `197px` | Settings connection card height | measured |
| `--size-settings-variable-action-gap` | `15px` | Settings variable action gap | measured |
| `--size-settings-assignment-heading-gap` | `20px` | Settings assignment heading gap | measured |
| `--size-settings-assignment-icon-gap` | `6px` | Settings assignment icon gap | measured |
| `--size-settings-action-height` | `32px` | Settings action height | measured |
| `--size-settings-scoring-description` | `830px` | Settings scoring description | measured |
| `--size-settings-mail-family` | `356px` | Settings mail family | measured |
| `--size-settings-mail-size` | `150px` | Settings mail size | measured |
| `--size-settings-mail-preview-width` | `570px` | Settings mail preview width | measured |
| `--size-settings-mail-preview-height` | `120px` | Settings mail preview height | measured |
| `--size-settings-illustration-width` | `190px` | Settings illustration width | measured |
| `--size-settings-help-flag-width` | `26px` | Settings help flag width | measured |
| `--size-settings-help-flag-height` | `44px` | Settings help flag height | measured |
| `--leading-settings-body` | `20px` | Settings body | measured |
| `--size-settings-pipeline-illustration` | `64px` | Settings layout and navigation › settings pipeline illustration | existing value |
| `--size-settings-domain-illustration` | `460px` | Settings domain illustration | measured |
| `--size-settings-model-illustration` | `330px` | Settings model illustration | measured |
| `--size-settings-feature-illustration` | `220px` | Settings feature illustration | measured |
| `--size-settings-sandbox-illustration` | `144px` | Settings sandbox illustration | measured |
| `--size-settings-code-illustration` | `260px` | Settings code illustration | measured |
| `--size-settings-admin-tools-illustration` | `340px` | Settings admin tools illustration | measured |
| `--size-settings-copy-illustration` | `330px` | Settings copy illustration | measured |
| `--size-settings-circuit-illustration` | `325px` | Settings circuit illustration | measured |
| `--size-settings-builder-illustration` | `460px` | Settings builder illustration | measured |
| `--size-settings-builder-copy` | `900px` | Settings builder copy | measured |
| `--text-settings-start-title` | `20px` | Settings start title | measured |
| `--text-settings-start-feature` | `16px` | Settings start feature | measured |
| `--text-settings-api-card-heading` | `16px` | Settings api card heading | measured |
| `--text-settings-api-total` | `18px` | Settings api total | measured |
| `--text-settings-webforms-start` | `18px` | Settings webforms start | measured |
| `--text-settings-connections-group` | `11px` | Settings connections group | measured |
| `--size-settings-start-copy` | `560px` | Settings start copy | measured |
| `--size-settings-teamspace-card` | `340px` | Settings teamspace card | measured |
| `--size-settings-teamspace-icon` | `54px` | Settings teamspace icon | measured |
| `--size-settings-migration-tile` | `100px` | Settings migration tile | measured |
| `--size-settings-migration-gap` | `35px` | Settings migration gap | measured |
| `--size-settings-support-date` | `380px` | Settings support date | measured |
| `--size-settings-role-connector` | `20px` | Settings layout and navigation › settings role connector | existing value |
| `--radius-settings-card` | `8px` | Settings layout and navigation › settings card | existing value |
| `--text-settings-title` | `1.25rem` | Settings layout and navigation › settings title | existing value |
| `--text-settings-body` | `0.875rem` | Settings layout and navigation › settings body | existing value |
| `--text-settings-home-link` | `0.9375rem` | Settings layout and navigation › settings home link | existing value |
| `--text-settings-audit` | `0.8125rem` | Settings layout and navigation › settings audit | existing value |
| `--duration-settings-nav` | `0.2s` | Settings layout and navigation › settings nav | existing value |
| `--shadow-settings-footer` | `0 -1px 4px color-mix(in srgb, var(--color-text) 12%, transparent)` | Settings footer | measured |
| `--size-rail-row-width` | `calc(var(--size-rail-width) - 2 * var(--size-rail-inset))` | Default shell navigation width minus both row insets | from spec |
| `--size-rail-row-height` | `30px` | app-shell.md › Rail/pinned rows › Row box and rhythm › "300 wide x 30 high"; also Rail/active row and Rail/nested link | from spec |
| `--size-rail-row-gap` | `6px` | app-shell.md › Rail/pinned rows › Row box and rhythm › "6 px between rows" | from spec |
| `--size-rail-row-pitch` | `36px` | app-shell.md › Rail/pinned rows › Row box and rhythm › "starts y 55, then 36 px vertical pitch" | from spec |
| `--size-rail-nested-row-pitch` | `32px` | app-shell.md › Rail/nested link › Row and indent › "32 px pitch" | from spec |
| `--size-rail-nested-row-gap` | `2px` | Rail/nested link: 32 px pitch minus 30 px row | from spec |
| `--size-rail-inset` | `10px` | app-shell.md › Rail/pinned rows › Row box and rhythm › "10 px side inset" | from spec |
| `--size-rail-nested-indent` | `30px` | app-shell.md › Rail/nested link › Row and indent › "Indent from fixed-link label is 30 px" | from spec |
| `--size-rail-nested-icon-offset` | `28px` | Rail/nested link: icon x 48 minus fixed icon x 20 | from spec |
| `--size-rail-nested-label-gap` | `14px` | Rail/nested link: label x 78 minus icon right x 64 | from spec |
| `--size-rail-label-gap` | `12px` | app-shell.md › Rail/pinned link › Icon, label, and type › "label starts x 48; approx. 12 px gap" | from spec |
| `--size-rail-icon` | `16px` | app-shell.md › Rail/pinned link › "icon approx. 16 x 16 at x 20-36"; also Rail/nested link › "icon approx. 16 x 16" | from spec |
| `--size-rail-group-icon` | `16px` | Shell navigation group icon | from spec |
| `--size-rail-search-icon` | `15px` | app-shell.md › Rail/local Search › Input box › "Search icon approx. 15 x 15 at x 20-35" | from spec |
| `--size-rail-scrollbar-width` | `8px` | app-shell.md › Rail/scrollbar › Visible thumb › "x 312-320 ... 8 px wide" | from spec |
| `--size-rail-group-gap` | `9px` | app-shell.md › Rail/group heading › Row, icon, label, chevron › "top gap after local Search is about 9 px" | from spec |
| `--size-rail-header-top` | `11px` | Rail/product selector: top y 11 | from spec |
| `--size-rail-nav-start` | `5px` | Rail/pinned rows: y 55 minus the 50 px header | from spec |
| `--size-rail-product-gap` | `8px` | Rail/product selector: label x 53 minus mark right x 45 | from spec |
| `--size-rail-pinned-region` | `227px` | Rail/teamspace divider: y 277 minus the 50 px header | from spec |
| `--size-rail-teamspace-top` | `11px` | Rail/teamspace selector: y 289 minus divider bottom y 278 | from spec |
| `--size-rail-teamspace-group-gap` | `49px` | Rail/group heading: top y 362 minus selector bottom y 313; reserves later Search footprint | from spec |
| `--size-rail-header-inset` | `15px` | app-shell.md › Rail/product selector › Visible occupied box › "x 15-150, y 11-41" | from spec |
| `--size-rail-product-selector-height` | `30px` | app-shell.md › Rail/product selector › Visible occupied box › "30 high" | from spec |
| `--size-rail-product-mark` | `30px` | app-shell.md › Rail/product selector › Visible occupied box › "Product mark occupies x 15-45, 30 x 30" | from spec |
| `--size-rail-product-caret` | `10px` | app-shell.md › Rail/product selector › Visible occupied box › "solid filled down caret, `#C2CBDE`, ink x 138-148, y 24-29 (10 wide × 5 high; 9 px wide on its top row, narrowing to a point)" | from spec |
| `--size-rail-selector-height` | `24px` | app-shell.md › Rail/teamspace selector › Occupied row › "y 289-313; about 24 high" | from spec |
| `--size-rail-selector-inset` | `13px` | app-shell.md › Rail/teamspace selector › Occupied row › "left inset 13 px" | from spec |
| `--size-rail-monogram` | `24px` | app-shell.md › Rail/teamspace selector › Occupied row › "24 x 24 coloured monogram block at x 13-37" | from spec |
| `--size-rail-overflow-trigger` | `30px` | app-shell.md › Rail/teamspace overflow trigger › Icon bounds › "Open trigger gains `#374D7F` fill in a 30 x 30 box" | from spec |
| `--size-topbar-icon` | `18px` | app-shell.md › Top bar/right controls › Order, sizing, spacing › "other line icons about 18 x 18"; "applications grid is about 18 x 18" | from spec |
| `--size-topbar-control-pitch` | `34px` | app-shell.md › Top bar/right controls › Order, sizing, spacing › "icon centres roughly 34 px apart after quick create" | from spec |
| `--size-topbar-control-gap` | `2px` | Top bar/right controls: 34 px centres minus half the 34 px settings slot and half the 30 px avatar | from spec |
| `--size-topbar-quick-create` | `28px` | app-shell.md › Top bar/right controls › Order, sizing, spacing › "Quick-create box x 1176-1204, y 10-38 (28 x 28)" | from spec |
| `--size-topbar-avatar` | `30px` | app-shell.md › Top bar/right controls › Order, sizing, spacing › "Avatar is about 30 x 30 circular" | from spec |
| `--size-topbar-search-width` | `235px` | app-shell.md › Top bar/global search › Footprint › "x 929-1164, y 8-40; 235 x 32" | from spec |
| `--size-topbar-search-height` | `32px` | app-shell.md › Top bar/global search › Footprint › "235 x 32" | from spec |
| `--size-topbar-search-icon` | `17px` | app-shell.md › Top bar/global search › Footprint › "Search glyph approx. 17 x 17" | from spec |
| `--size-menu-width` | `237px` | app-shell.md › Teamspace More Actions menu › Outer bounds and placement › "about 237 x 187" | from spec |
| `--size-menu-offset` | `18px` | app-shell.md › Teamspace More Actions menu › Outer bounds and placement › "about 18 px to its right" | from spec |
| `--size-menu-inset` | `6px` | app-shell.md › Teamspace More Actions menu › Item geometry › "inner horizontal inset 6 px" | from spec |
| `--size-menu-item-height` | `30px` | app-shell.md › Teamspace More Actions menu › Item geometry › "first three visible bands about 30 px high"; list-views.md › View options popover › "30 px option rows"; View Settings popover › "rows around 30 px high"; Selected / disabled › "highlighted settings-menu row 250 × 30 px" | from spec |
| `--size-menu-icon` | `16px` | app-shell.md › Teamspace More Actions menu › Item geometry › "icon approx. 16 x 16" | from spec |
| `--size-menu-label-gap` | `12px` | app-shell.md › Teamspace More Actions menu › Item geometry › "about 12 px between icon and label" | from spec |
| `--size-list-inset` | `16px` | list-views.md › Leads content canvas › "16 px content inset" | from spec |
| `--size-list-tab-height` | `42px` | list-views.md › Header and tab strip › "tab strip about 42 px high" | from spec |
| `--size-list-pill-width` | `75.5px` | list-views.md › Header and tab strip › "selected view pill 75.5 × 26 px" | from spec |
| `--size-list-pill-height` | `26px` | list-views.md › Header and tab strip › "selected view pill 75.5 × 26 px" | from spec |
| `--size-list-toolbar-height` | `47px` | list-views.md › Toolbar › "About 47 px high below tab strip" | from spec |
| `--size-list-toolbar-inset-end` | `20px` | Reference measurement at 1485×812: toolbar actions end 20 px from the right edge | measured |
| `--size-list-toolbar-divider-height` | `18px` | Reference measurement at 1485×812: vertical divider between Sort and view icons | measured |
| `--size-list-filter-width` | `202px` | list-views.md › Filter panel › "202 px wide including its 1 px borders" | from spec |
| `--size-list-filter-max-width` | `302px` | Reference measurement at 1485×812: maximum resized filter panel width | measured |
| `--size-list-filter-resize-hit` | `8px` | Filter panel resize handle pointer hit band | implementation fit |
| `--size-list-filter-resize-line` | `2px` | Filter panel resize handle active vertical edge line | implementation fit |
| `--size-list-filter-resize-grip-width` | `5px` | Filter panel resize handle centre grip width | implementation fit |
| `--size-list-filter-resize-grip-height` | `28px` | Filter panel resize handle centre grip height | implementation fit |
| `--duration-list-filter-slide` | `100ms` | Reference measurement at 1485×812: 0.1 s linear margin slide on filter open/close | measured |
| `--size-list-filter-gap` | `10px` | list-views.md › Filter panel › "10 px gap to the table" | from spec |
| `--size-filter-editor-inset` | `23px` | list-views.md › Visual layout › Checked filter checkbox / Filter operator dropdown: x 354 → 377 | from spec |
| `--size-filter-editor-top-gap` | `8px` | list-views.md › Visual layout › Same rows: checkbox bottom y 527 → operator top y 535 | from spec |
| `--size-filter-editor-value-gap` | `7px` | list-views.md › Visual layout › Filter operator dropdown / Filter value input: y 559 → 566 | from spec |
| `--size-filter-date-range-gap` | `3px` | list-views.md › Visual layout › Date range filter inputs (between): y 590 → 593 | from spec |
| `--size-filter-date-unit-width` | `80px` | list-views.md › Visual layout › Date unit filter dropdown: 80 × 24 px | from spec |
| `--size-filter-role-group-width` | `141px` | list-views.md › Visual layout › Role/Group filter search input: 141 × 25 px | from spec |
| `--size-filter-role-group-height` | `25px` | list-views.md › Visual layout › Role/Group filter search input: 141 × 25 px | from spec |
| `--size-filter-role-group-search-width` | `112px` | list-views.md › Visual layout › Role/Group filter search input: embedded search 112 × 16 px | from spec |
| `--size-filter-role-group-search-height` | `16px` | list-views.md › Visual layout › Role/Group filter search input: embedded search 112 × 16 px | from spec |
| `--size-filter-address-width` | `144px` | list-views.md › Filter operators by field type › compound_address value editors | from spec |
| `--size-filter-address-location-height` | `25px` | list-views.md › Filter operators by field type › compound_address location search input | from spec |
| `--size-filter-address-radius-height` | `54px` | list-views.md › Filter operators by field type › compound_address radius dropdown | from spec |
| `--size-filter-control-height` | `24px` | list-views.md › Visual layout › Filter operator dropdown, Filter value input | from spec |
| `--size-filter-operator-gap` | `5.5px` | list-views.md › Visual layout › intrinsic widths calibrated against contains 79px and is 36px | implementation fit |
| `--size-filter-range-width` | `100px` | list-views.md › Visual layout › Date range filter inputs (between): 100 × 24 px | from spec |
| `--size-filter-currency-range-height` | `25px` | list-views.md › Visual layout › Currency range filter inputs | from spec |
| `--size-filter-state-width` | `81px` | list-views.md › Visual layout › Boolean filter value dropdown | from spec |
| `--size-filter-choice-width` | `170px` | list-views.md › Visual layout › Picklist filter multi-select popover | from spec |
| `--size-filter-choice-height` | `220px` | list-views.md › Visual layout › Picklist filter multi-select popover | from spec |
| `--size-filter-choice-row-height` | `28px` | list-views.md › Visual layout › Picklist filter multi-select popover option rows | from spec |
| `--size-filter-user-width` | `327px` | list-views.md › Visual layout › Owner selector popover | from spec |
| `--size-filter-user-type-width` | `77px` | list-views.md › Visual layout › Owner selector popover type selector | from spec |
| `--size-filter-user-search-width` | `229px` | list-views.md › Visual layout › Owner selector popover search field | from spec |
| `--size-filter-user-header-height` | `28px` | list-views.md › Visual layout › Owner selector popover header controls | from spec |
| `--size-filter-user-body-height` | `174px` | list-views.md › Visual layout › Owner selector popover list body | from spec |
| `--size-filter-user-row-height` | `41px` | list-views.md › Visual layout › Owner selector popover entry rows | from spec |
| `--size-filter-control-min-width` | `36px` | list-views.md › Visual layout › Filter operator dropdown: shortest observed is selector | from spec |
| `--radius-filter-control` | `3px` | list-views.md › Visual layout › Filter operator dropdown, Filter value input | from spec |
| `--size-filter-operator-list-width` | `146px` | list-views.md › Visual layout › Open operator list | from spec |
| `--size-filter-operator-list-height` | `220px` | list-views.md › Visual layout › Open operator list, scrollable dropdown body | from spec |
| `--size-filter-operator-row-height` | `27px` | list-views.md › Visual layout › Open operator list, item rows | from spec |
| `--size-filter-operator-list-offset` | `1px` | list-views.md › Visual layout › Filter operator dropdown / Open operator list: y 559 → 560 | from spec |
| `--size-list-filter-padding` | `18px` | list-views.md › Filter panel › "18 px horizontal inner padding" | from spec |
| `--size-list-filter-search-height` | `34px` | list-views.md › Filter content › "34 px high including its 1 px border" | from spec |
| `--size-list-filter-search-icon` | `13.5px` | list-views.md › Filter content › "about 13.5 × 13.5 px" | from spec |
| `--size-list-filter-search-icon-inset` | `11.5px` | list-views.md › Filter content › "starting 11.5 px inside the field's outer left edge" | from spec |
| `--size-list-filter-search-padding` | `31px` | list-views.md › Filter content › "the placeholder text starting 32 px inside that edge". Padding is that inset minus the 1 px border | from spec |
| `--size-list-filter-search-width` | `167px` | list-views.md › Filter content › "167 px wide" | from spec |
| `--size-list-filter-search-end-inset` | `15px` | list-views.md › Filter content › "15 px from its inner right edge" | from spec |
| `--size-list-filter-title-inset-top` | `20.5px` | list-views.md › Filter content › "panel inner top edge to heading ink top 20.5 px" | from spec |
| `--size-list-filter-title-line` | `13px` | list-views.md › Filter content › heading baseline 32 px − ink top 20.5 px, tuned for Figtree baseline probe | derived from spec |
| `--size-list-filter-group-heading-line` | `20px` | list-views.md › Filter content › line box taller than 15.5 px heading; baseline 15 px below top, 5 px above bottom (no descender clip) | derived from spec |
| `--size-list-filter-heading-to-search` | `19.5px` | list-views.md › Filter content › "heading baseline to the search field's top edge 21 px" minus title line extent below baseline | derived from spec |
| `--size-list-filter-search-to-group` | `18px` | list-views.md › Filter content › search bottom to first group baseline 33 px, minus 15 px baseline inset in group heading line box | derived from spec |
| `--size-list-filter-group-to-row` | `7px` | list-views.md › Filter content › "group heading baseline to its first row's top edge 12 px" minus 5 px below baseline in line box | derived from spec |
| `--size-list-filter-group-gap` | `16px` | list-views.md › Filter content › last row bottom to next group baseline 31 px, minus 15 px baseline inset in line box | derived from spec |
| `--size-list-filter-row-height` | `30px` | list-views.md › Filter content › "checkbox rows about 30 px high" | from spec |
| `--size-list-filter-row-padding` | `6px` | list-views.md › Filter content › "with lines 16 px apart" and "a two-line row 44 px high". Each side is (44 − 32) / 2 | from spec |
| `--size-list-filter-label-width` | `126px` | list-views.md › Filter panel row label › "wrapping container width boundary is" `Not observed`; 126 px is fitted so "Latest Email Status" (119.5 px) stays one line while "Untouched Records" and the compound-address label wrap after their first word group | lead decision (MEP-230, fitted to the measured breaks) |
| `--size-list-filter-chevron-width` | `8px` | list-views.md › Filter content › "about 8 × 4.5 px" | from spec |
| `--size-list-filter-chevron-height` | `4.5px` | list-views.md › Filter content › "about 8 × 4.5 px" | from spec |
| `--size-list-filter-chevron-offset` | `1.25px` | list-views.md › Filter content › triangle top 6 px above heading baseline; centers chevron in 20 px line box (3.75 px above baseline vs 5 px box center) | derived from spec |
| `--size-list-filter-heading-inset` | `17.5px` | list-views.md › Filter content › "the heading text starting 17.5 px inside that edge" | from spec |
| `--size-list-filter-button-width` | `69.5px` | list-views.md › Selected / disabled › "Active Filter button 69.5 × 27 px" | from spec |
| `--size-list-filter-button-height` | `27px` | list-views.md › Selected / disabled › "Active Filter button 69.5 × 27 px" | from spec |
| `--size-list-filter-toggle-icon-width` | `15px` | list-views.md › Filter toggle, panel open › funnel "solid glyph ink" box "15 × 16 px" | from spec |
| `--size-list-filter-toggle-icon-height` | `16px` | list-views.md › Filter toggle, panel open › funnel "solid glyph ink" box "15 × 16 px" | from spec |
| `--size-list-filter-toggle-icon-gap` | `9.5px` | list-views.md › Filter toggle, panel open › gap from the funnel "solid glyph ink" right edge to "Text label" left edge | derived from spec |
| `--radius-list-toolbar-tile` | `3.5px` | list-views.md › Filter toggle, panel open › "corner radius" (3.5–4 px); the View type switcher selected tile uses the same range. Kept at the low end | from spec |
| `--size-list-header-height` | `37px` | list-views.md › Table header and rows › "Header 37 px high: 35 px white plus a 2 px `#DCDBEE` bottom border". The 37 px box includes that border | from spec |
| `--size-related-list-column-popover` | `310px` | Related list column popover | measured |
| `--size-related-list-column-options` | `280px` | Related list column options | measured |
| `--size-list-header-border` | `2px` | list-views.md › Table header and rows › "2 px `#DCDBEE` bottom border" | from spec |
| `--size-list-header-rule` | `23.5px` | list-views.md › Table header and rows › "23.5 px tall" | from spec |
| `--size-list-header-rule-offset` | `6px` | list-views.md › Table header and rows › "starting 6 px below the header's top edge" | from spec |
| `--text-canvas-name` | `17px` | Canvas name | measured |
| `--text-canvas-small-name` | `14px` | Canvas small name | measured |
| `--text-canvas-status` | `13px` | Canvas status | measured |
| `--text-canvas-subtitle` | `12px` | Canvas subtitle | measured |
| `--size-canvas-custom-row` | `132px` | Canvas custom row | measured |
| `--size-canvas-custom-picture` | `58px` | Canvas custom picture | measured |
| `--radius-canvas-custom-picture` | `12px` | Canvas custom picture | measured |
| `--size-canvas-tile-width` | `336px` | Canvas tile width | measured |
| `--size-canvas-tile-height` | `258px` | Canvas tile height | measured |
| `--size-canvas-tile-gap` | `18px` | Canvas tile gap | measured |
| `--radius-canvas-tile` | `6px` | Canvas tile | measured |
| `--size-canvas-tile-picture` | `50px` | Canvas tile picture | measured |
| `--size-canvas-table-row` | `58px` | Canvas table row | measured |
| `--size-canvas-table-header` | `38px` | Canvas table header | measured |
| `--size-canvas-table-picture` | `30px` | Canvas table picture | measured |
| `--color-canvas-table-header` | `#edf3fd` | Canvas table header | measured |
| `--color-canvas-mail` | `#00766e` | Canvas mail | measured |
| `--color-canvas-phone` | `#9a4200` | Canvas phone | measured |
| `--size-canvas-presentation-bar` | `34px` | Canvas presentation bar | measured |
| `--size-canvas-presentation-select` | `26px` | Canvas presentation select | measured |
| `--size-canvas-design-select` | `260px` | Canvas design select | measured |
| `--size-list-chart-add` | `18px` | List chart add | measured |
| `--size-list-chart-control` | `30px` | List chart control | measured |
| `--size-list-chart-choice` | `136px` | List chart choice | measured |
| `--size-list-chart-interval` | `72px` | List chart interval | measured |
| `--size-list-chart-date` | `148px` | List chart date | measured |
| `--size-list-chart-date-fluid` | `15.45cqi` | List chart date fluid | measured |
| `--size-split-editor-label` | `130px` | Split editor label | measured |
| `--size-split-editor-field` | `390px` | Split editor field | measured |
| `--size-split-editor-control` | `34px` | Split editor control | measured |
| `--size-split-mobile-filter-max` | `40%` | Split view filter panel height on a phone | interim |
| `--text-split-editor-heading` | `17px` | Split editor heading | measured |
| `--size-sheet-row` | `35px` | Sheet row | measured |
| `--size-sheet-badge-compact` | `36px` | Sheet badge compact | measured |
| `--size-sheet-column` | `200px` | Sheet column | measured |
| `--size-sheet-column-max` | `320px` | Sheet column max | measured |
| `--size-sheet-selection` | `60px` | Sheet selection | measured |
| `--size-list-row-height` | `36px` | list-views.md › Table header and rows › "Single-line rows are 36 px" | from spec |
| `--size-list-row-pitch` | `37px` | list-views.md › Table header and rows › "repeat every 37 px" | from spec |
| `--size-list-row-pad` | `9px` | list-views.md › Table header and rows › "a row is 9 px" | from spec |
| `--size-list-line-height` | `18px` | list-views.md › Table header and rows › "18 px per text line" | from spec |
| `--size-list-leading-width` | `240px` | list-views.md › Leading table strips › "From the table edge at x=548 to the first data column edge at x=788 (240 px)" | from spec |
| `--size-list-leading-pair-width` | `100px` | list-views.md › Leading table strips › "The unlabeled leading cell and the selection cell together span 100 px" | from spec |
| `--size-list-badge-width` | `140px` | list-views.md › Leading table strips › "The badge strip is 140 px" | from spec |
| `--size-list-activity-ribbon-width` | `125px` | Reference measurement at 1485×812: row activity flag ribbon width | measured |
| `--size-list-checkbox-inset` | `10px` | list-views.md › Leading table strips › "10 px inside the pair's right edge" | from spec |
| `--size-list-checkbox-offset` | `12px` | list-views.md › Leading table strips › "starts 12 px below the top edge of a body row" | from spec |
| `--size-list-column-width` | `200px` | list-views.md › Data and trailing column widths › "200 px per column" | from spec |
| `--size-list-cell-inset` | `12px` | list-views.md › Data and trailing column widths › "Header and cell text starts 12 px inside the column edge" | from spec |
| `--size-list-settings-width` | `40px` | list-views.md › Data and trailing column widths › "40 px at the right edge" | from spec |
| `--size-list-settings-row-width` | `320px` | Reference measurement at 1485×812: settings menu row inside 334 px popover | measured |
| `--size-list-empty-offset` | `30px` | list-views.md › Empty view › "starts 30 px below the band's top edge" | from spec |
| `--size-list-footer-height` | `31px` | list-views.md › Table footer › "31 px high between two 1 px `#DCDBEE` lines". The 31 px band is between the lines; the lines are not included | from spec |
| `--size-list-footer-gap-before` | `21px` | list-views.md › Table footer › "Previous at x 1335.5–1341.5, range text at x 1362.5–1402.5" | from spec |
| `--size-list-footer-gap-after` | `19.5px` | list-views.md › Table footer › "range text at x 1362.5–1402.5, Next at x 1422–1428" | from spec |
| `--size-list-footer-end` | `26px` | list-views.md › Table footer › "26 px inside the table's inner right edge" | from spec |
| `--size-list-chevron-width` | `6px` | list-views.md › Table footer › "Chevron ink is 6 × 11 px" | from spec |
| `--size-list-chevron-height` | `11px` | list-views.md › Table footer › "Chevron ink is 6 × 11 px" | from spec |
| `--size-list-view-icon` | `26px` | list-views.md › Selected / disabled › "active list presentation icon tile 26 × 26 px" | from spec |
| `--size-list-view-switcher-gap` | `6px` | list-views.md › View type switcher › "6 px uniform inter-button gap" | from spec |
| `--size-list-view-switcher-offset` | `7.5px` | list-views.md › View type switcher › fitted from "32 px center pitch" so the first tile lands on the measured edge against the 8 px group gap | derived from spec |
| `--size-list-view-type-list` | `15.5px` | list-views.md › View type switcher › bulleted-list "15.5 × 15.5 px" ink box | from spec |
| `--size-list-view-type-split` | `16px` | list-views.md › View type switcher › vertical-split "16 × 16 px" ink box | from spec |
| `--size-list-view-type-grid` | `16px` | list-views.md › View type switcher › grid "16 × 16 px" ink box | from spec |
| `--size-list-view-type-chart` | `15px` | list-views.md › View type switcher › pie "15 × 15 px" ink box | from spec |
| `--size-list-view-type-connected-width` | `17px` | list-views.md › View type switcher › connected-blocks "17 × 13 px" ink box | from spec |
| `--size-list-view-type-connected-height` | `13px` | list-views.md › View type switcher › connected-blocks "17 × 13 px" ink box | from spec |
| `--size-list-view-type-cards-width` | `16px` | list-views.md › View type switcher › stacked-rows "16 × 15.5 px" ink box | from spec |
| `--size-list-view-type-cards-height` | `15.5px` | list-views.md › View type switcher › stacked-rows "16 × 15.5 px" ink box | from spec |
| `--size-list-view-type-arrow-width` | `11px` | list-views.md › View type switcher › trailing dropdown arrow "11 × 6.5 px" ink box | from spec |
| `--size-list-view-type-arrow-height` | `6.5px` | list-views.md › View type switcher › trailing dropdown arrow "11 × 6.5 px" ink box | from spec |
| `--color-detail-divider` | `#d6d6e3` | record-detail.md › Details card › "`Hide Details` divider is 1 px `#D6D6E3`" | from spec |
| `--size-detail-card-width` | `906px` | record-detail.md › Canvas and tab row › "first card left x 552, right x 1458" (906 px wide) | from spec |
| `--size-detail-card-padding` | `20px` | record-detail.md › Related-list card › "Heading starts x 572" with card x 552 (20 px inset) | from spec |
| `--size-detail-business-label-width` | `153.5px` | record-detail.md › Business card › labels end x 725.5 with card x 552 and 20 px inset | from spec |
| `--size-detail-business-label-value-gap` | `45.5px` | record-detail.md › Business card › values start x 771, labels end x 725.5 | from spec |
| `--size-detail-business-row-pitch` | `44px` | Record business card row pitch | existing value |
| `--size-detail-business-handset` | `26px` | Record detail › detail business handset | existing value |
| `--size-detail-handset-icon` | `12px` | Detail handset icon | measured |
| `--color-detail-business-handset` | `#047857` | Record detail › detail business handset | existing value |
| `--color-detail-business-handset-bg` | `#def6e9` | Record detail › detail business handset bg | existing value |
| `--size-detail-details-label-width` | `129px` | record-detail.md › Details card › left-column labels end x 701 with card x 552 and 20 px inset | from spec |
| `--size-detail-details-label-value-gap` | `36.5px` | record-detail.md › Details card › left values start x 737.5, labels end x 701 | from spec |
| `--size-detail-details-row-pitch` | `44px` | record-detail.md › Details card › "44 px average pitch for single-line rows" | from spec |
| `--size-detail-details-wrapped-row-pitch` | `60px` | record-detail.md › Details value wrapping › two-line value line 1 to next row label | from spec |
| `--size-detail-column-width` | `433.5px` | record-detail.md › Details card › right-column labels end x 1134.5, left labels end x 701 | from spec |
| `--size-detail-business-min-height` | `287px` | record-detail.md › Business card › y 265–552 | from spec |
| `--size-detail-business-padding-block-start` | `42.75px` | record-detail.md › Business card › first label text top y 311.5 with card y 265 | from spec |
| `--size-detail-business-padding-block-end` | `21.75px` | record-detail.md › Business card › card height 287 px with five 44.5 px rows | from spec |
| `--size-detail-details-toggle-padding-block` | `12.75px` | record-detail.md › Details card › divider y 608 with card y 564.5 | from spec |
| `--size-detail-details-sections-margin-top` | `18.25px` | record-detail.md › Details divider & headings › divider bottom y 609 to first section heading cap y 631 (22 px to cap minus 3.75 px cap inset) | from spec |
| `--size-detail-section-title-margin-block` | `0 32.5px` | record-detail.md › Details divider & headings › section heading baseline y 641.5 to first field label text top y 681.5 (40 px) minus 7.5 px line-box trim | derived from spec |
| `--size-detail-inter-section-gap` | `26px` | record-detail.md › Details divider & headings › Twitter label cap to Address heading cap (70 px) minus row remainder | derived from spec |
| `--size-detail-audit-line-pitch` | `18.5px` | record-detail.md › Details Created By / Modified By › cap-to-cap line pitch | from spec |
| `--size-detail-multiline-line-pitch` | `15.5px` | record-detail.md › Details value wrapping › wrapped Lead Name cap-to-cap pitch | from spec |
| `--size-detail-wrapped-link-line-pitch` | `19.5px` | record-detail.md › Details value wrapping › wrapped Website cap-to-cap pitch | from spec |
| `--size-detail-cap-height` | `10.5px` | typography.md › List and detail text roles › cap height for text-md | from spec |
| `--size-detail-card-width-rail-hidden` | `1126px` | record-detail.md › Hidden-rail layout › cards span x 332–1458 | from spec |
| `--size-detail-column-width-rail-hidden` | `543px` | record-detail.md › Hidden-rail layout › two-column content inside 1126 px card | derived from spec |
| `--size-detail-field-pencil-size` | `14px` | record-detail.md › Details field pencil › solid ink box | from spec |
| `--size-detail-field-pencil-inset` | `12px` | Detail field pencil inset | measured |
| `--size-detail-field-hover-height` | `36px` | Detail field hover height | measured |
| `--size-detail-field-pencil-above-label-cap` | `3px` | record-detail.md › Details field pencil › antialiased ink top 1.5 px above label cap and ink bottom on the baseline; the margin lands on the icon box, whose ink starts ~0.9 px inside it, so the box offset carries 1.5 px more than the spec's ink figure | derived from spec |
| `--size-list-view-name-width` | `600px` | list-views.md › View edit form › "name input spans roughly 600 px" | from spec |
| `--size-list-column-lane-width` | `280px` | list-views.md › View edit form › "selected-column lane about 280 px wide" | from spec |
| `--size-button-split-height` | `33px` | list-views.md › Create and action buttons › "Split Create Lead 137.5 × 33 px" | from spec |
| `--size-button-split-arrow` | `34px` | list-views.md › Create and action buttons › "a 34 px arrow segment" | from spec |
| `--size-button-gap` | `8.5px` | list-views.md › Create and action buttons › "An 8.5 px gap separates it from the ellipsis button" | from spec |
| `--size-button-ellipsis-width` | `44px` | list-views.md › Create and action buttons › "ellipsis button, which is 44 × 32 px" | from spec |
| `--size-button-ellipsis-height` | `32px` | list-views.md › Create and action buttons › "ellipsis button, which is 44 × 32 px" | from spec |
| `--color-form-required` | `#ff5d5a` | record-detail.md › Lead Information rows › Required left bar | from spec |
| `--color-form-caret` | `#838892` | record-detail.md › Lead Information rows › picklist caret | from spec |
| `--color-form-input-end` | `#f0f4ff` | record-detail.md › Composite inputs › owner picker and currency end section | from spec |
| `--color-form-portrait-ring` | `#b4b4b4` | record-detail.md › Form surface and Lead Image › portrait ring | from spec |
| `--size-form-required-bar` | `3px` | record-detail.md › Lead Information rows › Required left bar | from spec |
| `--size-form-option-height` | `32px` | record-detail.md › Country panel / Standard picklist › row pitch | from spec |
| `--size-form-list-padding` | `6px` | record-detail.md › Standard picklist › padding above and below | from spec |
| `--size-form-picklist-height` | `224px` | Form picklist height | measured |
| `--size-form-country-height` | `270px` | record-detail.md › Country panel › panel height | from spec |
| `--size-form-owner-height` | `179px` | record-detail.md › Owner dropdown › panel height | from spec |
| `--size-choice-viewport-inset` | `12px` | Overlay collision boundary | interim viewport safety inset; not reference-measured |
| `--size-form-panel-min-width` | `110px` | record-detail.md › Standard picklist › Salutation panel | smallest observed panel; content may expand |
| `--size-form-panel-search-min-width` | `303px` | record-detail.md › Country panel | measured width; interim mapping for narrow module selectors |
| `--size-form-panel-owner-min-width` | `299.5px` | record-detail.md › Owner dropdown | measured width; interim mapping for activity owner triggers |
| `--size-form-prefix-width` | `110px` | record-detail.md › Composite inputs › Salutation panel width | from spec |
| `--size-form-prefix-divider-offset` | `94px` | record-detail.md › Composite inputs › Salutation divider from outer left | from spec |
| `--size-form-prefix-caret-gap` | `11px` | record-detail.md › Composite inputs › Salutation caret before divider | from spec |
| `--size-form-caret-width` | `8px` | record-detail.md › Lead Information rows › picklist caret width | from spec |
| `--size-form-caret-height` | `5px` | record-detail.md › Lead Information rows › picklist caret height | from spec |
| `--size-form-caret-inset-end` | `12px` | record-detail.md › Lead Information rows › caret inset from outer right | from spec |
| `--size-form-input-end` | `32px` | record-detail.md › Composite inputs › owner/currency end section width | from spec |
| `--size-form-input-end-icon` | `16px` | record-detail.md › Composite inputs › end-section icon size | from spec |
| `--size-form-currency-prefix-inset` | `11.5px` | record-detail.md › Composite inputs › currency prefix inset | from spec |
| `--size-form-currency-divider-gap` | `9.5px` | record-detail.md › Composite inputs › currency divider after prefix text | from spec |
| `--size-form-currency-divider-height` | `20px` | record-detail.md › Composite inputs › currency divider height | from spec |
| `--size-form-currency-divider-top` | `7px` | record-detail.md › Composite inputs › currency divider vertical offset | from spec |
| `--size-form-owner-caret-gap` | `9px` | record-detail.md › Composite inputs › owner caret before end section | from spec |
| `--shadow-form-focus-glow` | `0 0 6px rgb(84 100 255 / 0.56)` | record-detail.md › Lead Information rows › focused input soft glow (Interim) | lead decision |
| `--size-form-panel-inset-inline` | `11px` | record-detail.md › Dropdown panel › Country / Owner search horizontal inset | from spec |
| `--size-form-panel-search-top` | `12px` | record-detail.md › Dropdown panel › search top inset | from spec |
| `--size-form-panel-search-height-owner` | `30px` | record-detail.md › Dropdown panel › Owner search height | from spec |
| `--size-form-panel-check-inset` | `15px` | record-detail.md › Dropdown panel › check mark from panel outer left | from spec |
| `--size-form-panel-owner-check-inset` | `16px` | record-detail.md › Dropdown panel › Owner selected check mark | from spec |
| `--size-form-panel-check-width` | `11.5px` | record-detail.md › Dropdown panel › check ink width | from spec |
| `--size-form-panel-check-height` | `8.5px` | record-detail.md › Dropdown panel › check ink height | from spec |
| `--size-form-panel-option-text-inset` | `32.5px` | record-detail.md › Dropdown panel › option text start | from spec |
| `--size-form-panel-selected-fill-inset` | `7px` | record-detail.md › Dropdown panel › Standard picklist selected fill inset | from spec |
| `--size-form-panel-selected-fill-height` | `32px` | record-detail.md › Dropdown panel › Standard picklist selected fill height | from spec |
| `--size-form-panel-search-icon-inset` | `11.5px` | record-detail.md › Dropdown panel › magnifier inset in search | from spec |
| `--size-form-panel-search-icon-size` | `13.5px` | record-detail.md › Dropdown panel › magnifier size | from spec |
| `--size-form-panel-search-text-inset` | `33px` | record-detail.md › Dropdown panel › search text after icon (11.5 + 13.5 + 8) | derived from spec |
| `--size-form-panel-list-first-gap` | `7.5px` | record-detail.md › Dropdown panel › Country first row below search | from spec |
| `--size-form-panel-owner-avatar-inset` | `32px` | record-detail.md › Dropdown panel › Owner avatar from panel left | from spec |
| `--size-form-panel-owner-row-pitch` | `41px` | record-detail.md › Dropdown panel › Owner row pitch | from spec |
| `--size-form-panel-owner-avatar-size` | `30px` | record-detail.md › Dropdown panel › Owner avatar diameter | from spec |
| `--size-form-panel-owner-name-gap` | `11px` | record-detail.md › Dropdown panel › Owner name after avatar | from spec |
| `--size-form-panel-owner-content-top` | `12px` | record-detail.md › Dropdown panel › first owner row below search | from spec |
| `--size-form-panel-owner-content-bottom` | `13px` | record-detail.md › Dropdown panel › last avatar above panel bottom | from spec |
| `--size-checkbox` | `15px` | list-views.md › Selected / disabled › "Unselected checkboxes about 15 × 15 px"; Leading table strips › "The 15 × 15 px checkbox" | from spec |
| `--size-checkbox-border` | `2px` | list-views.md › Selected / disabled › "2 px `#C5C4D3` border"; Surface and line colors › "checkbox outline about 2 px" | from spec |
| `--size-checkbox-label-gap` | `8.5px` | list-views.md › Filter content › "the label starts 8.5 px after the checkbox" | from spec |
| `--size-checkbox-label-line` | `16px` | list-views.md › Filter content › "with lines 16 px apart" | from spec |
| `--size-dialog-width` | `400px` | list-views.md › Manage Columns dialog › "about 400 px wide" | from spec |
| `--size-dialog-height` | `770px` | list-views.md › Manage Columns dialog › "770 px high" | from spec |
| `--size-dialog-padding` | `30px` | list-views.md › Manage Columns dialog › "30 px inner padding" | from spec |
| `--color-confirm-dialog-body` | `#434d5e` | record-detail.md › Unsaved changes modal › Modal body › color `#434D5E` | from spec |
| `--size-record-delete-dialog-width` | `690px` | Record delete dialog width | measured |
| `--size-confirm-dialog-padding-block-start` | `29.5px` | record-detail.md › Unsaved changes modal › "Top padding 29.5 px" | from spec |
| `--size-confirm-dialog-padding-inline` | `26.5px` | record-detail.md › Unsaved changes modal › "left padding 26.5 px" | from spec |
| `--size-confirm-dialog-padding-block-end` | `26px` | record-detail.md › Unsaved changes modal › "26 px bottom" | from spec |
| `--size-confirm-dialog-title-gap` | `18.5px` | record-detail.md › Unsaved changes modal › title to body gap | from spec |
| `--size-confirm-dialog-message-actions-gap` | `30.5px` | record-detail.md › Unsaved changes modal › body to actions gap | from spec |
| `--size-confirm-dialog-actions-gap` | `10.5px` | record-detail.md › Unsaved changes modal › button gap | from spec |
| `--size-unsaved-dialog-stay-width` | `91px` | record-detail.md › Unsaved changes modal › Secondary action | from spec |
| `--size-unsaved-dialog-leave-width` | `130.5px` | record-detail.md › Unsaved changes modal › Destructive action | from spec |
| `--color-unsaved-dialog-stay-border` | `#d6d8e8` | record-detail.md › Unsaved changes modal › Secondary action › border | from spec |
| `--color-unsaved-dialog-stay-start` | `#ffffff` | record-detail.md › Unsaved changes modal › Secondary action › gradient start | from spec |
| `--color-unsaved-dialog-stay-end` | `#f1f0f7` | record-detail.md › Unsaved changes modal › Secondary action › gradient end | from spec |
| `--color-unsaved-dialog-stay-text` | `#313949` | record-detail.md › Unsaved changes modal › Secondary action › label ink | from spec |
| `--color-unsaved-dialog-leave-start` | `#ff4657` | record-detail.md › Unsaved changes modal › Destructive action › gradient start | from spec |
| `--color-unsaved-dialog-leave-end` | `#e33041` | record-detail.md › Unsaved changes modal › Destructive action › gradient end | from spec |
| `--color-unsaved-dialog-leave-text` | `#ffffff` | record-detail.md › Unsaved changes modal › Destructive action › label ink | from spec |
| `--size-list-selection-counter-width` | `170px` | list-views.md › Selection toolbar › counter strip "170 × 42 px" | from spec |
| `--size-list-selection-counter-height` | `42px` | list-views.md › Selection toolbar › counter strip "170 × 42 px" | from spec |
| `--size-list-selection-clear-width` | `34px` | list-views.md › Selection toolbar › Clear action link "34 × 16 px" | from spec |
| `--size-list-selection-clear-height` | `16px` | list-views.md › Selection toolbar › Clear action link "34 × 16 px" | from spec |
| `--size-list-selection-strip-gap` | `15px` | list-views.md › Selection toolbar › gap between the counter "170 × 42 px" strip and the record-action "356 × 32 px" strip | derived from spec |
| `--size-list-selection-button-gap` | `8px` | list-views.md › Selection toolbar › pitch across the "356 × 32 px" strip of the four buttons | derived from spec |
| `--size-list-selection-send-email-width` | `101px` | list-views.md › Selection toolbar › Send Email "101 × 32 px" | from spec |
| `--size-list-selection-tags-width` | `73px` | list-views.md › Selection toolbar › Tags "73 × 32 px" | from spec |
| `--size-list-selection-actions-width` | `45px` | list-views.md › Selection toolbar › Actions menu button "45 × 32 px" | from spec |
| `--size-list-selection-menu-row-height` | `32px` | list-views.md › Selection Actions menu › "item rows 32 px high" | from spec |
| `--size-list-mass-update-button-width` | `113px` | list-views.md › Visual layout › Selection toolbar › Mass Update button | from spec |
| `--size-mass-update-dialog-width` | `484px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › modal container | from spec |
| `--size-mass-update-dialog-height` | `207px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › modal container | from spec |
| `--size-mass-update-dialog-padding-inline` | `31px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › field selector inset | from spec |
| `--size-mass-update-dialog-title-padding-inline-start` | `32.5px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › modal title | from spec |
| `--size-mass-update-dialog-title-line-height` | `18.5px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › modal title block | from spec |
| `--size-mass-update-dialog-padding-block-start` | `29.5px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › title position | from spec |
| `--size-mass-update-dialog-padding-block-end` | `31px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › bottom inset | from spec |
| `--size-mass-update-dialog-title-fields-gap` | `32px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › title to field row | from spec |
| `--size-mass-update-dialog-fields-actions-gap` | `30px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › inputs to buttons | from spec |
| `--size-mass-update-field-selector-width` | `122px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › field selector | from spec |
| `--size-mass-update-value-width` | `285px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › value placeholder | from spec |
| `--size-mass-update-field-gap` | `15px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › horizontal gap | from spec |
| `--size-mass-update-cancel-width` | `74px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › Cancel button | from spec |
| `--size-mass-update-update-width` | `76px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › Update button | from spec |
| `--size-mass-update-actions-gap` | `11.5px` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › button gap | from spec |
| `--color-mass-update-value-disabled-fill` | `#f5f6f8` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › disabled value fill | from spec |
| `--color-mass-update-value-border` | `#d9dce2` | leads-write-behaviour.md › Visual Layout of Mass Update Modal › value border | from spec |
| `--size-popover-view-width` | `128px` | list-views.md › View options popover › "About 128 px wide" | from spec |
| `--size-popover-views-width` | `320px` | Reference measurement at 1485×812: custom views list popover width | measured |
| `--size-popover-import-width` | `180px` | list-views.md › Create More / Actions menus › "Import menu about 180 px wide" | from spec |
| `--size-popover-actions-width` | `342px` | Reference measurement at 1485×812: list actions popover width | measured |
| `--size-popover-settings-width` | `334px` | Reference measurement at 1485×812: table settings popover width | measured |
| `--size-popover-column-options-width` | `151px` | list-views.md › Column options menu › "151 px wide (x 963–1114)" | from spec |
| `--size-list-menu-row-height` | `32px` | Reference measurement at 1485×812: views list and list actions menu row height | measured |
| `--size-popover-sort-width` | `384px` | Reference measurement at 1485×812: sort popover width | measured |
| `--size-popover-sort-height` | `157px` | list-views.md › Sort popover › "About 385 × 157 px" | from spec |
| `--size-popover-sort-field-width` | `150px` | list-views.md › Sort popover › "two side-by-side selectors around 150 px wide" | from spec |
| `--size-popover-sort-field-height` | `28px` | list-views.md › Sort popover › "28 px high" | from spec |
| `--size-popover-sort-field-top` | `57px` | list-views.md › Sort popover › "Both selectors sit at y 195–223"; outer box "y 138–296" (195 − 138) | from spec |
| `--size-popover-sort-inset-inline` | `31px` | list-views.md › Sort popover › "31 px from the outer left edge" | from spec |
| `--size-popover-sort-inset-end` | `39px` | list-views.md › Sort popover › "39 px from the outer right edge" | from spec |
| `--size-popover-sort-field-gap` | `15px` | list-views.md › Sort popover › "after a 15 px gap" | from spec |
| `--size-popover-sort-label-gap` | `18px` | list-views.md › Sort popover › "glyphs at x 444.5–489.5, y 162–174.5" | from spec |
| `--size-popover-sort-actions-offset` | `20px` | list-views.md › Sort popover › "20 px below the selectors" | from spec |
| `--size-popover-sort-button-height` | `27px` | list-views.md › Sort popover › "27 px high" | from spec |
| `--size-popover-sort-button-gap` | `8px` | list-views.md › Sort popover › "after an 8 px gap" | from spec |
| `--size-popover-sort-field-dropdown-width` | `380px` | list-views.md › Sort By field dropdown › "380 × 268 px popover" | from spec |
| `--size-popover-sort-field-dropdown-height` | `268px` | list-views.md › Sort By field dropdown › "380 × 268 px popover" | from spec |
| `--size-popover-sort-field-dropdown-list-offset` | `46px` | list-views.md › Sort By field dropdown › panel "y 222–490" and "y 268–488" band above the list (268 − 222) | from spec |
| `--size-popover-sort-field-dropdown-list-height` | `220px` | list-views.md › Sort By field dropdown › "scrollable list body 378 × 220 px" (the 378 px width is the panel minus both 1 px borders, so it is not a token) | from spec |
| `--size-popover-alphabet-width` | `59px` | list-views.md › All alphabet dropdown › "Outer popover box approx 59 px wide" | from spec |
| `--size-popover-alphabet-height` | `412px` | list-views.md › All alphabet dropdown › "412 px visible height" | from spec |
| `--size-popover-alphabet-inset` | `6px` | list-views.md › All alphabet dropdown › "approx 6 px horizontal padding around option rows" | from spec |
| `--size-popover-alphabet-row-width` | `45px` | list-views.md › All alphabet dropdown › "27 item rows 45 px wide and 23 px high" | from spec |
| `--size-popover-alphabet-row-height` | `23px` | list-views.md › All alphabet dropdown › "27 item rows 45 px wide and 23 px high" | from spec |
| `--size-detail-timeline-width` | `906px` | record-detail.md › Layout › Visual layout › Timeline › White timeline surface › "x 552–1458" | from spec |
| `--size-detail-timeline-subtab-row-height` | `38.5px` | record-detail.md › Layout › Visual layout › Timeline › White timeline surface › "subtab row is 38.5 px high including its 1 px bottom line" | from spec |
| `--size-detail-timeline-subtab-inset` | `30px` | record-detail.md › Layout › Visual layout › Timeline › White timeline surface › active underline spans x 582–642; tab box starts x 30 relative to surface | from spec |
| `--size-detail-timeline-subtab-padding-inline` | `6px` | record-detail.md › Layout › Visual layout › Timeline › White timeline surface › "about 6 px past the label ink on each side" | from spec |
| `--size-detail-timeline-subtab-underline-height` | `3px` | record-detail.md › Layout › Visual layout › Timeline › White timeline surface › "underline is 3 px thick" | from spec |
| `--size-detail-timeline-history-padding-top` | `25px` | record-detail.md › Layout › Visual layout › Timeline › History controls › "button's top edge is 25 px below the subtab line" | from spec |
| `--size-detail-timeline-history-padding-inline` | `26px` | record-detail.md › Layout › Visual layout › Timeline › History controls › "`Timeline History` text starts x 578" (26 px inside the surface at x 552); the filter panel shares this inset, so it sits 1 px farther in than the spec's "x 577–1433" and measures 854 px wide against 856 px | from spec |
| `--size-detail-timeline-filter-button-width` | `42px` | record-detail.md › Layout › Visual layout › Timeline › History controls › "42 × 30 px" | from spec |
| `--size-detail-timeline-filter-button-height` | `30px` | record-detail.md › Layout › Visual layout › Timeline › History controls › "42 × 30 px" | from spec |
| `--size-detail-timeline-filter-button-gap` | `11px` | record-detail.md › Layout › Visual layout › Timeline › History controls › heading to filter button gap (measured) | from spec |
| `--size-detail-timeline-filter-panel-gap` | `15px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "15 px below the filter button" | from spec |
| `--size-detail-timeline-filter-panel-padding-block-start` | `15px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "its cap top is 19 px below the panel's top edge in row 1" measures the glyph, not the box; the 15 px panel padding + 4 px field gap that land the label box there is the UI Lead's box model (MEP-143 review round 2, item 4) | lead decision |
| `--size-detail-timeline-filter-panel-padding-inline` | `20px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "the first starts 21 px inside the panel's left edge" minus the panel's 1 px border | derived from spec |
| `--size-detail-timeline-filter-panel-padding-bottom` | `16px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "The panel's bottom edge is 16 px below the row-2 controls" measures the outer edge, but this token is the inner padding: the panel's 1 px border adds a px, so the delivered gap under row 2 measures 17 px against the spec's 16 px (UI Lead approval measurement A3: +1 px, kept inside the ±1 px threshold) | lead decision |
| `--size-detail-timeline-filter-field-gap` | `4px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › the row states label caps only; the 4 px label-box to selector-top gap is the UI Lead's box model (MEP-143 review round 2, item 5) and is what keeps the row-1 cap at the spec's 19 px | lead decision |
| `--size-detail-timeline-filter-selector-row-gap` | `8px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "8 px gaps" between row-1 selectors | from spec |
| `--size-detail-timeline-filter-row2-margin-top` | `14px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › row-2 label "18 px below the bottom edge of the row-1 selectors" measures the cap; the UI Lead's box target is 14–15 px (MEP-143 review round 2, item 1), shipped as 14 px above the label box | lead decision |
| `--size-detail-timeline-filter-selector-width` | `250px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "250 px wide" | from spec |
| `--size-detail-timeline-filter-selector-height` | `33px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "33 px high" (Modules, Sources) | from spec |
| `--size-detail-timeline-filter-selector-padding-inline` | `11px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "Selector text ink starts 12 px right of the selector's outer left edge" minus the selector's 1 px border (UI Lead review round 2, item 13 states the box) | derived from spec |
| `--size-detail-timeline-filter-caret-width` | `9px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "9 px wide" caret; the CSS triangle is two half-pixel side borders, so it measures 8 px on screen (UI Lead approval measurement A7: −1 px, within the ±1 px threshold) | from spec |
| `--size-detail-timeline-filter-caret-height` | `5px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › "5 px high" caret | from spec |
| `--size-detail-timeline-filter-caret-inset` | `12px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › caret right tip 12 px inside selector | from spec |
| `--size-detail-timeline-apply-height` | `32px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › Apply Filter "103 × 32 px" | from spec |
| `--size-detail-timeline-apply-padding-inline` | `14px` | record-detail.md › Layout › Visual layout › Timeline › Expanded History filter › Apply Filter measures 103 × 32 px; the spec gives the width, never the padding — 14 px is the UI Lead's box target (MEP-143 review round 2, item 12) and renders 103.1875 px wide | lead decision |
| `--size-detail-timeline-track-offset` | `25px` | record-detail.md › Layout › Visual layout › Timeline › Event track › badge starts 25 px below filter panel or button | from spec |
| `--size-detail-timeline-date-badge-width` | `130px` | record-detail.md › Layout › Visual layout › Timeline › Event track › "130 × 27 px" badge | from spec |
| `--size-detail-timeline-date-badge-height` | `27px` | record-detail.md › Layout › Visual layout › Timeline › Event track › "130 × 27 px" badge | from spec |
| `--size-detail-timeline-date-badge-offset-inline` | `25px` | record-detail.md › Layout › Visual layout › Timeline › Event track › badge x 577; surface x 552 | from spec |
| `--size-detail-timeline-connector-height` | `25px` | record-detail.md › Layout › Visual layout › Timeline › Event track › "runs 25 px from the badge's bottom edge to the icon's top edge". The same 25 px is reused for the rail segment between two icons on one day; the capture holds one event per day, so that same-day pitch is unmeasured | Interim (same-day reuse) |
| `--size-detail-timeline-track-center` | `125.5px` | record-detail.md › Layout › Visual layout › Timeline › Event track › connector at x 677–678; surface x 552 | from spec |
| `--size-detail-timeline-time-column-end` | `98.5px` | record-detail.md › Layout › Visual layout › Timeline › Event track › time ends 9.5 px left of icon at x 660 | from spec |
| `--size-detail-timeline-event-icon` | `36px` | record-detail.md › Layout › Visual layout › Timeline › Event track › "36 px circle" | from spec |
| `--size-detail-timeline-event-icon-offset-inline` | `108px` | record-detail.md › Layout › Visual layout › Timeline › Event track › icon x 660–696; surface x 552 | from spec |
| `--size-detail-timeline-event-column-gap` | `17.5px` | record-detail.md › Layout › Visual layout › Timeline › Event track › title x 713.5; icon ends x 696 | from spec |
| `--size-detail-timeline-event-line-height` | `18px` | record-detail.md › Layout › Visual layout › Timeline › Event track › "the title's cap top is 10 px and the byline's cap top 29 px below the icon's top edge"; the spec gives cap positions, the 18 px line box that reproduces them is the UI Lead's box model (MEP-143 review round 2, item 10). The filter-field label reuses this box | lead decision |
| `--size-detail-timeline-event-body-padding-top` | `7px` | record-detail.md › Layout › Visual layout › Timeline › Event track › title cap 10 px below the icon's top edge is the spec measure; the 7 px body offset that produces it is the UI Lead's box model (MEP-143 review round 2, item 10) | lead decision |
| `--size-detail-timeline-event-row-padding-bottom` | `18px` | no spec row measures the row box: 7 px body offset + 36 px icon + 18 px = a 61 px pitch, which is how the same-day icons land 25 px apart (UI Lead review round 2, item 11). The capture holds one event per day | Interim |
| `--size-detail-timeline-day-gap` | `16px` | no spec row measures the space between day groups and the capture holds one event per day, so the group gap is unobserved | Interim |
| `--size-select-user-panel-max-height` | `100dvh` | record-detail.md › Select User dialog › Backdrop and modal › viewport-limited growth (Interim) | from spec |
| `--size-record-picker-mobile-table-max` | `40dvh` | Record picker table height on a phone | interim |
| `--size-select-user-summary-text-offset` | `20px` | record-detail.md › Select User dialog › Search and selected summary › label/name baseline y 84 with row top y 64 | from spec |
| `--size-select-user-summary-label-margin-top` | `5px` | record-detail.md › Select User dialog › Search and selected summary › baseline y 84 with `--text-md` ink box | from spec |
| `--size-select-user-dialog-width` | `882px` | record-detail.md › Select User dialog › Backdrop and modal › "882 px wide" | from spec |
| `--radius-select-user-dialog-bottom` | `12px` | record-detail.md › Select User dialog › Backdrop and modal › "12 px lower corners" | from spec |
| `--size-select-user-dialog-inset` | `31px` | record-detail.md › Select User dialog › Search and selected summary › search x 325 (325 − 294) | from spec |
| `--size-select-user-title-cap-top` | `29px` | record-detail.md › Select User dialog › Title › "cap top y 29" | from spec |
| `--size-select-user-title-cap-inset` | `3px` | record-detail.md › Select User dialog › Title › cap top y 29 with bold `--text-2xl` box alignment | from spec |
| `--size-select-user-search-top` | `64px` | record-detail.md › Select User dialog › Search and selected summary › "y 64–98" | from spec |
| `--size-select-user-search-width` | `300px` | record-detail.md › Select User dialog › Search and selected summary › "300 × 34" | from spec |
| `--size-select-user-search-height` | `34px` | record-detail.md › Select User dialog › Search and selected summary › "300 × 34" | from spec |
| `--size-select-user-table-top` | `119px` | record-detail.md › Select User dialog › User table › "Frame … y 119–270.5" | from spec |
| `--size-select-user-table-header-band` | `32px` | record-detail.md › Select User dialog › User table › "Header band y 120–152" | from spec |
| `--size-select-user-table-header-cap-adjust` | `2px` | record-detail.md › Select User dialog › User table › cap centre y 136 with `--text-md` semibold | from spec |
| `--size-select-user-table-header-rule` | `2px` | record-detail.md › Select User dialog › User table › "2 px `#D9E0EB` rule" | from spec |
| `--size-select-user-table-row-height` | `38px` | record-detail.md › Select User dialog › User table › "Rows are 38 px high" | from spec |
| `--size-select-user-table-row-divider` | `1px` | record-detail.md › Select User dialog › User table › "1 px `#EEF1F7` rules" | from spec |
| `--size-select-user-table-footer-gap` | `20px` | record-detail.md › Select User dialog › Backdrop and modal › "footer … 20 px below the table frame" | from spec |
| `--size-select-user-dialog-bottom-padding` | `30.5px` | record-detail.md › Select User dialog › Backdrop and modal › "30.5 px above the dialog's lower edge" | from spec |
| `--size-select-user-done-height` | `32px` | record-detail.md › Select User dialog › Footer › "32 px high" | from spec |
| `--size-select-user-done-width` | `63.5px` | record-detail.md › Select User dialog › Footer › "`Done` x 1081.5–1145" | from spec |
| `--size-select-user-cancel-width` | `74.5px` | record-detail.md › Select User dialog › Footer › "`Cancel` x 996.5–1071" | from spec |
| `--size-select-user-footer-gap` | `10.5px` | record-detail.md › Select User dialog › Footer › "10.5 px gap" | from spec |
| `--size-select-user-summary-search-gap` | `16px` | record-detail.md › Select User dialog › Search and selected summary › search ends x 625, label starts x 641 | from spec |
| `--size-select-user-summary-label-width` | `92px` | record-detail.md › Select User dialog › Search and selected summary › label ink x 641–733 | from spec |
| `--size-select-user-summary-label-avatar-gap` | `8px` | record-detail.md › Select User dialog › Search and selected summary › label ends x 733, avatar x 741 | from spec |
| `--size-select-user-summary-avatar-name-gap` | `11px` | record-detail.md › Select User dialog › Search and selected summary › avatar ends x 771, name x 782 | from spec |
| `--size-select-user-avatar` | `30px` | record-detail.md › Select User dialog › Search and selected summary › "30 px" avatar | from spec |
| `--size-select-user-radio` | `15px` | record-detail.md › Select User dialog › Radio › "15 × 15 px circle" | from spec |
| `--size-select-user-radio-ring-selected` | `4px` | record-detail.md › Select User dialog › Radio › "4 px `#5464F2` ring" | from spec |
| `--size-select-user-radio-ring-unselected` | `2px` | record-detail.md › Select User dialog › Radio › "2 px `#C5C4D3` ring" | from spec |
| `--size-select-user-radio-centre` | `7px` | record-detail.md › Select User dialog › Radio › "7 px white centre" | from spec |
| `--color-select-user-table-border` | `#d9e0eb` | record-detail.md › Select User dialog › User table › "1 px `#D9E0EB` edge" | from spec |
| `--color-select-user-row-divider` | `#eef1f7` | record-detail.md › Select User dialog › User table › "1 px `#EEF1F7` rules" | from spec |
| `--size-select-user-table-radio-inset` | `20px` | record-detail.md › Select User dialog › User table › radio x 346 with frame x 325 (346 − 325 − 1 px frame edge) | from spec |
| `--size-select-user-table-radio-row-inset` | `13px` | record-detail.md › Select User dialog › User table › radio y 167 with row band y 154–192 | from spec |
| `--size-select-user-table-avatar-row-inset` | `4px` | record-detail.md › Select User dialog › User table › row avatar band y 158.5–188.5 within row y 154–192 | from spec |
| `--size-select-user-table-text-row-inset` | `14.5px` | record-detail.md › Select User dialog › User table › row name cap y 168.5 within row band | from spec |
| `--size-select-user-table-radio-column` | `36px` | record-detail.md › Select User dialog › User table › radio x 346–361 | from spec |
| `--size-select-user-table-avatar-column` | `60px` | record-detail.md › Select User dialog › User table › row avatar x 391–421 | from spec |
| `--size-select-user-table-name-column` | `141.5px` | record-detail.md › Select User dialog › User table › name x 432, Role x 573.5 | from spec |
| `--size-select-user-table-role-column` | `164.5px` | record-detail.md › Select User dialog › User table › Role x 573.5, Email x 738 | from spec |
| `--size-select-user-table-email-column` | `253px` | record-detail.md › Select User dialog › User table › Email x 738, Profile x 991 | from spec |
| `--size-select-user-table-name-header-inset` | `31px` | record-detail.md › Select User dialog › User table › `User Name` label x 392, avatar column ends x 361 | from spec |
| `--size-select-user-table-avatar-inset` | `30px` | record-detail.md › Select User dialog › User table › avatar x 391 after radio column | from spec |
| `--size-select-user-table-name-text-inset` | `11px` | record-detail.md › Select User dialog › User table › name x 432 after avatar x 421 | from spec |
| `--size-form-layout-subpixel-trim` | `1px` | record-detail.md › Layout › Visual layout › Create/edit form › layout width helpers subtract 1 px for subpixel alignment | from spec |
| `--size-form-strip-height` | `57px` | record-detail.md › Layout › Visual layout › Create/edit form › Fixed title/action strip › "y 50–107" | from spec |
| `--size-form-strip-padding-end` | `8px` | MEP-172 interim › Save button inset from card right edge | from spec |
| `--size-form-card-inset` | `12px` | record-detail.md › Layout › Visual layout › Create/edit form › Form surface and Lead Image › "section title starts x 344" with card at x 332 | from spec |
| `--size-form-mobile-input-min` | `200px` | Narrowest form input on a phone | interim |
| `--size-form-first-title-center` | `30px` | MEP-172 interim › first section title row center relative to card top | from spec |
| `--size-form-first-content-top` | `63px` | MEP-172 interim › first section content (Lead Image portrait) below card top | from spec |
| `--size-form-section-gap` | `55.5px` | MEP-172 interim › legacy/unused (superseded by section-title-center-above/below; not referenced in layout CSS) | from spec |
| `--size-form-section-title-center-above` | `61px` | MEP-172 / MEP-174 › section title center below previous section content | from spec |
| `--size-form-section-title-center-below` | `33px` | MEP-172 / MEP-174 › section content top 33px below section title center | from spec |
| `--size-form-portrait` | `48px` | record-detail.md › Layout › Visual layout › Create/edit form › Form surface and Lead Image › "48 px diameter" | from spec |
| `--size-form-label-column-left` | `172px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › "Labels end at x 516" with section at x 344 | from spec |
| `--size-form-label-column-right` | `221.5px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › "Labels end at x 1094.5" in the right column | from spec |
| `--size-form-page-label-column-right` | `207px` | Record form › form page label column right | existing value |
| `--size-form-label-gap` | `37px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › "37 px before their input" | from spec |
| `--size-form-input-left-width` | `320px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › "Left inputs x 553–873 (320 px wide)" | from spec |
| `--size-form-input-right-width` | `314.5px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › "right inputs x 1131.5–1446 (314.5 px wide)" | from spec |
| `--size-form-column-gap` | `258.5px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › horizontal span from left input end to right input start (right label column + label gap; not a CSS flex gap) | from spec |
| `--color-form-client-script` | `#ffffff` | Record form › form client script | existing value |
| `--color-form-client-script-bg` | `#282c33` | Record form › form client script bg | existing value |
| `--color-form-client-script-hover` | `#3c424c` | Record form › form client script hover | existing value |
| `--size-form-label-line-height` | `17.5px` | MEP-172 interim › wrapped field label line height | from spec |
| `--size-form-label-padding-top` | `8px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › label block below the row top (MEP-172 interim, kept by MEP-234) | from spec |
| `--size-form-label-baseline-offset` | `1px` | record-detail.md › Layout › Visual layout › Form text baselines › row 1 label cap top y 324 (12 px below the input top y 312); painted so a wrapped label keeps the measured row height | from spec |
| `--size-form-input-group-width` | `303px` | MEP-172 interim › Address group input width | from spec |
| `--size-form-input-height` | `34px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › "34 px high" | from spec |
| `--size-form-row-pitch` | `54px` | record-detail.md › Layout › Visual layout › Create/edit form › Lead Information rows › "rows repeat every 54 px" (column gap uses pitch minus input height) | from spec |
| `--size-form-checkbox-inset-start` | `5px` | record-detail.md › Layout › Visual layout › Email Opt Out checkbox › "5 px inside left input column boundary (x 553)" | from spec |
| `--size-form-checkbox-inset-top` | `10px` | record-detail.md › Layout › Visual layout › Email Opt Out checkbox › box top "10 px top padding from y 744" inside the 34 px row | from spec |
| `--size-form-control-text-padding-top` | `2px` | record-detail.md › Layout › Visual layout › Form text baselines › input interior text "12 px top margin (input top y 312 to cap top y 324) and 12 px bottom margin (flat letter ink bottom y 334 to input bottom y 346)" | from spec |
| `--size-form-control-padding-inline` | `10px` | record-detail.md › Layout › Visual layout › Create/edit form › horizontal inset inside inputs | from spec |
| `--size-form-control-padding-block` | `8px` | record-detail.md › Layout › Visual layout › Create/edit form › Description textarea vertical inset | from spec |
| `--size-form-action-height` | `32px` | record-detail.md › Layout › Visual layout › Create/edit form › Create form button row; Select User dialog footer | from spec |
| `--size-form-action-gap` | `8px` | MEP-172 / MEP-174 › gap between strip action buttons | from spec |
| `--size-form-action-padding-inline` | `14px` | MEP-172 interim › strip action button horizontal padding | from spec |
| `--size-form-field-group-padding-end` | `15px` | MEP-172 / MEP-174 › Address group input inset from right border (outer edge to input right +1 px border) | from spec |
| `--size-form-field-group-body-top` | `30px` | MEP-172 / MEP-174 › first input below Address group top border (+1 px border to 31 px) | from spec |
| `--size-form-field-group-margin-bottom` | `17px` | MEP-172 / MEP-174 › space below Address frame before next section title | from spec |
| `--size-form-field-group-legend-inset` | `10px` | MEP-172 / MEP-174 › Address legend background box inset from group left | from spec |
| `--size-form-field-group-legend-padding-start` | `8.5px` | MEP-172 / MEP-174 › legend text inset inside background box | from spec |
| `--size-form-field-group-legend-padding-end` | `12.5px` | MEP-172 / MEP-174 › legend gap before top border resumes | from spec |
| `--size-form-field-group-legend-baseline-offset` | `3px` | MEP-174 / MEP-237 › legend `translateY` offset for baseline 8px below frame top | from spec |
| `--size-form-input-full-width` | `639px` | MEP-172 / MEP-174 › Description row control width (aligned with left inputs) | from spec |
| `--size-form-description-height` | `34px` | MEP-172 / MEP-174 › Description textarea initial height in layout demo | from spec |
| `--size-form-address-footer-bottom` | `15px` | record-detail.md › Address frame › coordinates bottom to frame bottom 52.5 px minus row gap 20 px and label line 17.5 px | from spec |
| `--size-form-address-radius` | `10px` | record-detail.md › Address frame › corner radius | from spec |
| `--size-form-coordinate-gap` | `10px` | record-detail.md › Address frame › Latitude to Longitude gap | from spec |
| `--color-form-clear-address` | `#a0a8b8` | record-detail.md › Address frame › Clear All ink | from spec |
| `--size-form-description-width` | `639px` | record-detail.md › Description Information and textarea › x 553–1192 | from spec |
| `--size-form-description-extra-gap` | `17px` | record-detail.md › Description Information and textarea › 17 px larger than standard section gap | from spec |
| `--size-form-description-rule-gap` | `40px` | record-detail.md › Description Information and textarea › bottom y 750.5 to rule y 790.5 | from spec |
| `--size-create-menu-width` | `670px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Popover panel › "x 534–1204, y 50–479 (670 × 429 px; border x 1203–1204, y 478–479)" | from spec |
| `--size-create-menu-height` | `429px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Popover panel › "x 534–1204, y 50–479 (670 × 429 px; border x 1203–1204, y 478–479)" | from spec |
| `--size-create-menu-offset` | `12px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Popover panel › "Anchored directly beneath top-bar `+` button at y 50"; panel top y 50 minus app-shell.md › Top bar/right controls › "Quick-create box x 1176–1204, y 10–38" bottom y 38 | from spec |
| `--size-create-menu-column-width` | `334.5px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Vertical divider › "1 px line `#EDF0F4` at x 868.5–869.5" minus the panel left edge x 534 | from spec |
| `--size-create-menu-inset-inline` | `31px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Search box › "x 565–852.5" minus the panel left edge x 534; the same row's "Inset 31.5 px from panel left edge" is the header ink, 0.5 px inside this box | from spec |
| `--size-create-menu-heading-top` | `11.3px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Left column header › "ink x 565.5–674.5, y 63.5–75" minus the panel top y 50 gives a 13.5 px ink inset. The header sets `line-height: 1`, where the 15.5 px Figtree ink band starts 2.2 px inside the line box, so the box inset is 11.3 px | from spec |
| `--size-create-menu-search-top` | `40px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Search box › "y 90–120" minus the panel top y 50 | from spec |
| `--size-create-menu-search-width` | `287.5px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Search box › "x 565–852.5 (287.5 × 30 px)" | from spec |
| `--size-create-menu-search-height` | `30px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Search box › "x 565–852.5 (287.5 × 30 px), y 90–120" | from spec |
| `--size-create-menu-list-top` | `75px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Module list › "10 visible before scroll, y 125–475" minus the panel top y 50 | from spec |
| `--size-create-menu-list-height` | `350px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Module list › "10 visible before scroll, y 125–475" | from spec |
| `--size-create-menu-row-height` | `32px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Module list › "row pitch 34 px" | from spec |
| `--size-create-menu-row-icon` | `7px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Module list › "ink x 579.5–586.5, y 138.5–145.5 in the first row (7 × 7 px, strokes about 1 px, `#313949`)" | from spec |
| `--size-create-menu-row-icon-inset` | `45.5px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Module list › glyph ink "x 579.5" minus the panel left edge x 534 | from spec |
| `--size-create-menu-row-label-gap` | `13px` | record-detail.md › Layout › Visual layout › Global create menu (`Create Records`) › Module list › "Text label starts x 599.5–600.5" minus the glyph ink end x 586.5 | from spec |

### Typeface

The board selected **Figtree** on 2026-10-04 (MEP-66). We serve our chosen open-license
font from its official source; we never copy the reference CRM's font files.

- Official file: https://github.com/erikdkennedy/figtree/raw/master/fonts/variable/Figtree%5Bwght%5D.ttf
- Embedded version: `Version 2.001`; variable `wght` axis 300–900, normal style.
- File: `apps/web/src/app/fonts/figtree/figtree-variable.ttf`, unchanged bytes.
- SHA-256: `c8d9e77bb970c18f7b55fd2d8c91f86c9e9cc42696da9c3e7bc4fffba1d3ef5a`.
- License: SIL OFL 1.1, unchanged `OFL.txt` beside the font.
- Official license: https://github.com/erikdkennedy/figtree/raw/master/OFL.txt
- License SHA-256: `140d37233e7f3ce7313798befa9600893bcceaf41a55fa0fa5ad52f7f657a268`.

To replace the typeface, update `--font-sans`, the single `@font-face` in `tokens.css`,
and the font folder with the official file and license. Then refit the size and weight
measurements in `typography.md`, update the tokens and this table, and verify the checksums,
rendered widths and weight axis. Components inherit `--font-sans` and need no family edits.

| `--color-record-primary-end` | `#134dc4` | record-detail.md › Header buttons › Primary bottom fill | from spec |
| `--color-record-secondary-start` | `#fdfdfe` | record-detail.md › Header buttons › Secondary top fill | from spec |
| `--color-record-secondary-end` | `#f1f0f7` | record-detail.md › Header buttons › Secondary bottom fill | from spec |
| `--color-record-arrow-disabled` | `#adb0b6` | record-detail.md › Record header › Pale previous chevron | from spec |
| `--color-record-tab-selected` | `#ebedff` | record-detail.md › Canvas and tab row › Selected slice fill | from spec |
| `--color-record-tab-border` | `#a3acff` | record-detail.md › Canvas and tab row › Selected slice border | from spec |
| `--color-record-rail-toggle-shown` | `#dfe4ef` | record-detail.md › Canvas and tab row › Circular rail button fill (rail shown) | from spec |
| `--color-record-rail-toggle-hidden-border` | `#e2e7ee` | record-detail.md › Hidden-rail layout › Rail toggle button › 1 px border | from spec |
| `--size-record-header-height` | `73px` | record-detail.md › Record header › 123 − 50 | from spec |
| `--size-record-portrait` | `48px` | record-detail.md › Record header › 48 × 48 portrait | from spec |
| `--color-record-initial` | `#edf0f4` | Record initial | measured |
| `--size-record-back-region` | `52px` | record-detail.md › Record header › 372 − 320 portrait offset | from spec |
| `--size-record-title-gap` | `15px` | record-detail.md › Record header › 435 − 420 title gap | from spec |
| `--size-record-title-separator-gap` | `6px` | record-detail.md › Record header › hyphen and company ink gaps | from spec |
| `--size-record-header-end` | `24px` | record-detail.md › Record header › Next chevron centred 35.5 px from header right edge | from spec |
| `--radius-record-menu-row` | `5px` | record-detail.md › More Options menu › Rows and groups › highlighted row corners | from spec |
| `--size-record-rail-width` | `220px` | record-detail.md › Related-list rail › 540 − 320 | from spec |
| `--size-record-side-panel-width` | `300px` | activities-record-detail.md › Visual layout V11 › white panel x=1170–1470 | from spec |
| `--size-record-rail-heading-height` | `38px` | record-detail.md › Related-list rail › 161 − 123 first-row offset | from spec |
| `--size-record-rail-text-inset` | `8.5px` | record-detail.md › Related-list rail › 340.5 − 332 label inset | from spec |
| `--size-record-rail-count` | `21px` | Least width of the record count beside a related list in the rail | measured |
| `--text-record-rail-count` | `13px` | Record count beside a related list in the rail | measured |
| `--color-record-rail-count` | `#f3f5ff` | Record count fill beside a related list in the rail | measured |
| `--size-record-contact-portrait` | `34px` | Round portrait of a contact on the page of a company | measured |
| `--color-record-contact-line-mail` | `#cfe1ff` | Fill of the envelope and handset icons of a contact on the page of a company | chosen |
| `--color-record-contact-line-phone` | `#c9f0d8` | Fill of the desk telephone icon of a contact on the page of a company | chosen |
| `--size-record-tab-row-height` | `62px` | record-detail.md › Canvas and tab row; Status strip › 185 − 123 card offset | from spec |
| `--size-record-tab-top` | `14px` | record-detail.md › Canvas and tab row › 137 − 123 pill offset | from spec |
| `--size-record-toggle-slot` | `36px` | record-detail.md › Canvas and tab row › 588 − 552 reserved slot | from spec |
| `--size-record-tab-width` | `222.5px` | record-detail.md › Hidden-rail layout › Outer tab pill › 222.5 wide; same pill with rail shown | from spec |
| `--size-record-tab-height` | `37px` | record-detail.md › Hidden-rail layout › Outer tab pill › 37 high | from spec |
| `--size-record-tab-inset` | `3px` | record-detail.md › Hidden-rail layout › Tab slices › 384 − 380 minus 1px border | from spec |
| `--size-record-tab-slice-width` | `108px` | record-detail.md › Canvas and tab row › 712 − 604 selected slice | from spec |
| `--size-record-tab-slice-height` | `29px` | record-detail.md › Hidden-rail layout › Tab slices › 29 high | from spec |
| `--size-record-menu-width` | `217px` | record-detail.md › More Options menu › Popover › 1380 − 1163 | from spec |
| `--size-record-menu-inset` | `5px` | record-detail.md › More Options menu › Rows and groups › 6 px inner highlight inset minus 1px edge; group padding | from spec |
| `--size-record-menu-inset-inline` | `5.75px` | record-detail.md › More Options menu › Rows and groups › Highlight width 1373 − 1169.5 = 203.5; (217 − 203.5) / 2 minus 1px border | from spec |
| `--size-record-menu-text-inset` | `10.25px` | record-detail.md › More Options menu › Rows and groups › 1180 − 1163 − 1 − 5.75 | from spec |
| `--size-record-column-selector-width` | `117px` | record-detail.md › Existing-capture button measurements; strip height and bottom offset derived from y748–809 and y731 | from spec |
| `--size-record-page-selector-width` | `150px` | record-detail.md › Existing-capture button measurements; strip height and bottom offset derived from y748–809 and y731 | from spec |
| `--size-record-page-selector-height` | `34px` | record-detail.md › Existing-capture button measurements; strip height and bottom offset derived from y748–809 and y731 | from spec |
| `--size-record-page-action-width` | `218px` | record-detail.md › Existing-capture button measurements; strip height and bottom offset derived from y748–809 and y731 | from spec |
| `--size-record-page-action-gap` | `19.5px` | record-detail.md › Existing-capture button measurements; strip height and bottom offset derived from y748–809 and y731 | from spec |
| `--size-record-page-strip-height` | `61px` | record-detail.md › Existing-capture button measurements; strip height and bottom offset derived from y748–809 and y731 | from spec |
| `--size-record-scroll-top` | `37px` | record-detail.md › Existing-capture button measurements; strip height and bottom offset derived from y748–809 and y731 | from spec |
| `--size-record-scroll-right` | `44px` | record-detail.md › Existing-capture button measurements; strip height and bottom offset derived from y748–809 and y731 | from spec |
| `--size-record-scroll-bottom` | `78px` | record-detail.md › Existing-capture button measurements; strip height and bottom offset derived from y748–809 and y731 | from spec |
| `--size-record-scroll-footer-gap` | `17px` | record-detail.md › Existing-capture button measurements › Scroll To Top disc bottom to strip separator | from spec |
| `--duration-record-scroll` | `700ms` | Record detail › record scroll | existing value |
| `--duration-record-scroll-button` | `200ms` | Record detail › record scroll button | existing value |
| `--duration-record-related-highlight` | `1500ms` | Record detail › record related highlight | existing value |
| `--duration-record-related-highlight-fade` | `250ms` | Record detail › record related highlight fade | existing value |
| `--duration-record-related-empty` | `800ms` | Record detail › record related empty | existing value |
| `--color-record-related-highlight` | `#fff3bf` | Record detail › record related highlight | existing value |
| `--size-record-demo-height` | `560px` | Task-authorized Interim; unmeasured Scroll To Top / synthetic demo height | not yet measured |
| `--color-status-current` | `#eeeffc` | record-detail.md › Visual layout › Status strip / current stage |
| `--color-status-terminal-border` | `#ffadac` | record-detail.md › Visual layout › Hidden-rail layout / Terminal control |
| `--color-status-terminal-fill` | `#ffecec` | record-detail.md › Visual layout › Hidden-rail layout / Terminal control |
| `--color-status-terminal-icon` | `#ff5d5a` | record-detail.md › Visual layout › Hidden-rail layout / Terminal control |
| `--color-status-check` | `#333333` | record-detail.md › Visual layout › Stage highlight and checkmark |
| `--radius-status-control` | `4px` | record-detail.md › Visual layout › Terminal control / menus |
| `--size-status-card-height` | `68px` | record-detail.md › Visual layout › Status strip card |
| `--size-status-card-inset` | `20px` | record-detail.md › Visual layout › Status strip card |
| `--size-status-band-height` | `28px` | record-detail.md › Visual layout › Status ribbon chevrons |
| `--size-status-chevron-tip` | `6px` | record-detail.md › Visual layout › Status ribbon chevrons / apex |
| `--size-status-stage-inset` | `18px` | record-detail.md › Visual layout › Status ribbon chevrons / label inset (interim natural widths) |
| `--size-status-label-gap` | `6.5px` | record-detail.md › Visual layout › Stage highlight and checkmark / icon to label |
| `--size-status-stage-thumb` | `14px` | record-detail.md › Visual layout › Terminal control / icon height, nearest stage icon |
| `--size-status-terminal-gap` | `11px` | record-detail.md › Visual layout › Status ribbon chevrons / terminal box gap |
| `--size-status-terminal-width` | `52px` | record-detail.md › Visual layout › Terminal control |
| `--size-status-terminal-height` | `27px` | record-detail.md › Visual layout › Terminal control |
| `--size-status-terminal-icon-width` | `28.5px` | record-detail.md › Visual layout › Terminal control / icon ink |
| `--size-status-terminal-icon-height` | `14px` | record-detail.md › Visual layout › Terminal control / icon ink |
| `--size-status-scroll-width` | `20px` | record-detail.md › Visual layout › Status strip card / inset (interim scroll control width) |
| `--size-status-stage-menu-width` | `207px` | record-detail.md › Visual layout › Stage dropdown panel |
| `--size-status-stage-menu-height` | `244px` | record-detail.md › Visual layout › Stage dropdown panel |
| `--size-status-stage-search-height` | `31px` | record-detail.md › Visual layout › Stage search input |
| `--size-status-terminal-menu-width` | `215.5px` | record-detail.md › Visual layout › Terminal popover |
| `--size-status-terminal-search-height` | `30.5px` | record-detail.md › Visual layout › Terminal search input |
| `--size-status-pointer-width` | `17px` | record-detail.md › Visual layout › Upward pointer / caret |
| `--size-status-pointer-height` | `8.5px` | record-detail.md › Visual layout › Upward pointer / caret |
| `--size-status-pointer-right` | `18px` | record-detail.md › Visual layout › Upward pointer / caret / right inset |
| `--size-status-option-height` | `35px` | record-detail.md › Visual layout › Stage option rows |
| `--size-status-option-inset` | `31.5px` | record-detail.md › Visual layout › Stage option rows / Terminal options |
| `--size-status-search-icon-inset` | `10px` | record-detail.md › Visual layout › Stage search input / nearest checkmark inset (interim) |
| `--size-status-options-padding` | `5px` | record-detail.md › Visual layout › Stage highlight and checkmark / top gap |
| `--size-status-check-inset` | `9px` | record-detail.md › Visual layout › Stage highlight and checkmark / left inset |
| `--size-status-check-width` | `10px` | record-detail.md › Visual layout › Stage highlight and checkmark |
| `--size-status-check-height` | `6.5px` | record-detail.md › Visual layout › Stage highlight and checkmark |
| `--size-status-group-inset` | `10.5px` | record-detail.md › Visual layout › Terminal group headers |
| `--size-status-terminal-options-top` | `6px` | record-detail.md › Visual layout › Terminal group headers / top offset |
| `--size-status-terminal-options-bottom` | `8px` | record-detail.md › Visual layout › Terminal options / panel bottom offset |
| `--size-status-terminal-header-height` | `29.5px` | record-detail.md › Visual layout › Terminal options / header to option pitch |
| `--size-status-terminal-option-height` | `29.5px` | record-detail.md › Visual layout › Terminal options / row pitch |
| `--size-status-terminal-divider-top` | `8.5px` | record-detail.md › Visual layout › Terminal divider / offset after option row |
| `--size-status-terminal-divider-bottom` | `6px` | record-detail.md › Visual layout › Terminal divider / next header offset |
| `--size-status-demo-wide` | `1126px` | record-detail.md › Visual layout › Hidden-rail layout / Status strip card |
| `--size-status-demo-narrow` | `906px` | record-detail.md › Visual layout › Record page / Status strip |
| `--radius-detail-inline-control` | `4px` | record-detail.md › Inline editor › Value box / corners |
| `--size-detail-inline-width` | `273px` | record-detail.md › Inline editor › Value box / width |
| `--size-detail-inline-value-inset` | `12.5px` | record-detail.md › Inline editor › Placeholder and arrow / text inset; adjusted for the shared input border |
| `--size-detail-inline-halo` | `7.5px` | record-detail.md › Inline editor › Value box / focus halo extent |
| `--shadow-detail-inline-edit-focus` | `0 0 2px color-mix(in srgb, var(--color-focus-ring) 40%, transparent)` | Detail inline edit focus | measured |
| `--size-detail-inline-action-size` | `21px` | record-detail.md › Inline editor › Cancel button / diameter; Save uses the issue’s accepted 21px diameter |
| `--size-detail-inline-action-icon` | `12px` | record-detail.md › Inline editor › Cancel button / original cross glyph, Interim implementation dimension |
| `--size-detail-inline-action-inset` | `10px` | record-detail.md › Inline editor › Save button / gap from value box |
| `--size-detail-inline-action-gap` | `6.5px` | record-detail.md › Inline editor › Cancel button / gap from Save |
| `--size-detail-inline-trailing-inset` | `27.5px` | record-detail.md › Inline editor › Value box / anchor offset, derived from the card padding and trailing action span |
| `--size-detail-inline-list-padding` | `6px` | record-detail.md › Inline editor › List panel / padding inside border |
| `--size-detail-inline-option-height` | `32px` | record-detail.md › Inline editor › Highlighted row / height |
| `--size-detail-inline-check-size` | `12px` | record-detail.md › Inline editor › Checkmark / original glyph width within the accepted ±1px tolerance |
| `--size-detail-inline-check-height` | `9px` | record-detail.md › Inline editor › Checkmark / original glyph height within the accepted ±1px tolerance |
| `--size-detail-inline-save-check-width` | `10px` | record-detail.md › Inline editor › Save button / checkmark width |
| `--size-detail-inline-save-check-height` | `7.5px` | record-detail.md › Inline editor › Save button / checkmark height |
| `--size-detail-inline-check-gap` | `6px` | record-detail.md › Inline editor › Checkmark / gap to label |
| `--text-merge-page-title` | `20px` | Merge page title | measured |
| `--size-merge-criteria-match` | `260px` | Merge criteria match | measured |
| `--size-merge-criterion-field` | `200px` | Merge criterion field | measured |
| `--size-merge-criterion-operator` | `150px` | Merge criterion operator | measured |
| `--size-merge-criterion-value` | `370px` | Merge criterion value | measured |
| `--size-merge-criterion-number` | `30px` | Merge criterion number | measured |
| `--radius-activity-form-control` | `4px` | Activity forms and inventory line items | Form layout |
| `--size-activity-form-field-start` | `243px` | Activity forms and inventory line items | Form layout |
| `--size-activity-form-field-width` | `674px` | Activity forms and inventory line items | Form layout |
| `--size-activity-form-strip-height` | `63px` | Activity forms and inventory line items | Form layout |
| `--size-activity-form-strip-content-offset` | `4.5px` | Activity forms and inventory line items | Form layout |
| `--size-activity-form-strip-inset` | `30px` | Activity forms and inventory line items | Form layout |
| `--color-activity-form-lookup` | `#69758a` | Activity forms and inventory line items | Form layout |
| `--color-activity-form-switch` | `#c8cdd6` | Activity forms and inventory line items | Form layout |
| `--color-activity-form-switch-subdued` | `#dee1e6` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-width` | `622px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-height` | `547px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-field-width` | `390px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-label-width` | `152px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-participant-button` | `24px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-title-inset` | `30px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-title-top` | `24px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-content-inset` | `30px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-content-end` | `12px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-footer-height` | `77px` | Activity forms and inventory line items | Form layout |
| `--size-meeting-window-footer-inset` | `25px` | Activity forms and inventory line items | Form layout |
| `--size-mail-compose-width` | `70%` | Mail compose width | measured |
| `--size-mail-compose-small-width` | `936px` | Mail compose small width | measured |
| `--size-mail-compose-small-height` | `598px` | Mail compose small height | measured |
| `--size-mail-compose-small-inset` | `20px` | Mail compose small inset | measured |
| `--size-mail-compose-header-height` | `44px` | Mail compose header height | measured |
| `--size-mail-compose-tab-width` | `160px` | Mail compose tab width | measured |
| `--size-mail-compose-control` | `24px` | Mail compose control | measured |
| `--size-mail-compose-control-gap` | `6px` | Mail compose control gap | measured |
| `--size-mail-compose-sender-height` | `52px` | Mail compose sender height | measured |
| `--size-mail-compose-sender-avatar` | `28px` | Mail compose sender avatar | measured |
| `--size-mail-compose-recipient-height` | `50px` | Mail compose recipient height | measured |
| `--size-mail-compose-recipient-avatar` | `20px` | Mail compose recipient avatar | measured |
| `--size-mail-compose-recipient-input` | `10ch` | Mail compose recipient input | measured |
| `--size-mail-compose-subject-height` | `44px` | Mail compose subject height | measured |
| `--size-mail-compose-toolbar-height` | `44px` | Mail compose toolbar height | measured |
| `--size-mail-compose-action-height` | `32px` | Mail compose action height | measured |
| `--size-mail-compose-footer-height` | `72px` | Mail compose footer height | measured |
| `--size-mail-compose-dot` | `6px` | Mail compose dot | measured |
| `--size-mail-compose-text` | `14px` | Mail compose text | measured |
| `--size-mail-compose-notice-text` | `12px` | Mail compose notice text | measured |
| `--duration-mail-compose-enter` | `500ms` | Mail compose enter | measured |
| `--color-mail-compose-tab` | `#5464f2` | Mail compose tab | measured |
| `--color-mail-compose-tab-text` | `#ffffff` | Mail compose tab text | measured |
| `--color-mail-compose-chip` | `#f0f4fc` | Mail compose chip | measured |
| `--color-mail-compose-notice` | `#fffbe6` | Mail compose notice | measured |
| `--size-call-form-box-left` | `var(--size-activity-form-field-start)` | Activity forms and inventory line items | Form layout |
| `--size-call-form-box-width` | `530px` | Activity forms and inventory line items | Form layout |
| `--size-call-form-time-width` | `76px` | Activity forms and inventory line items | Form layout |
| `--size-call-form-related-height` | `33px` | Activity forms and inventory line items | Form layout |
| `--size-call-form-reminder-height` | `33.5px` | Activity forms and inventory line items | Form layout |
| `--size-call-form-label-width` | `165px` | Activity forms and inventory line items | Form layout |
| `--size-call-form-label-gap` | `19px` | Activity forms and inventory line items | Form layout |
| `--size-call-form-required-width` | `3px` | Activity forms and inventory line items | Form layout |
| `--color-call-form-border` | `#c5c4d3` | Activity forms and inventory line items | Form layout |
| `--color-call-form-focus` | `#5464f2` | Activity forms and inventory line items | Form layout |
| `--color-call-form-required` | `#ff5d5a` | Activity forms and inventory line items | Form layout |
| `--radius-line-items-frame` | `8px` | Activity forms and inventory line items | Form layout |
| `--size-line-items-total-row` | `56px` | Activity forms and inventory line items | Form layout |
| `--size-line-items-header` | `33px` | Line items header | measured |
| `--size-line-items-control` | `34px` | Line items control | measured |
| `--size-line-items-serial` | `170px` | Line items serial | measured |
| `--size-line-items-serial-label` | `7ch` | Line items serial label | measured |
| `--size-line-items-product` | `324px` | Line items product | measured |
| `--size-line-items-description` | `64px` | Line items description | measured |
| `--size-line-items-quantity` | `89px` | Line items quantity | measured |
| `--size-line-items-price` | `109px` | Line items price | measured |
| `--size-line-items-amount` | `150px` | Line items amount | measured |
| `--size-line-items-adjustment` | `120px` | Line items adjustment | measured |
| `--size-line-items-add-width` | `88px` | Line items add width | measured |
| `--size-line-items-add-height` | `32px` | Line items add height | measured |
| `--size-line-items-add-offset` | `45px` | Line items add offset | measured |
| `--size-line-items-totals` | `377px` | Line items totals | measured |
| `--size-line-items-total-value` | `180px` | Line items total value | measured |
| `--size-line-items-order-band` | `58px` | Line items order band | measured |
| `--text-line-items` | `13px` | Line items | measured |
| `--text-line-items-section` | `14px` | Line items section | measured |
| `--text-detail-details-toggle` | `15px` | Details toggle and the title of the contacts card | measured |
| `--size-record-print-sidebar` | `250px` | Record print sidebar | measured |
| `--size-record-print-margin` | `20px` | Record print margin | measured |
| `--size-record-print-select-width` | `150px` | Record print select width | measured |
| `--size-record-print-select-height` | `34px` | Record print select height | measured |
| `--size-record-print-row` | `30px` | Record print row | measured |
| `--text-record-print-heading` | `18px` | Record print heading | measured |
| `--text-record-print-section` | `14px` | Record print section | measured |
| `--text-record-print-field` | `13px` | Record print field | measured |
| `--color-record-print-ground` | `#c6cedb` | Record print ground | measured |
| `--color-record-print-divider` | `#ebecf0` | Record print divider | measured |
| `--color-chart-1` | `#1f6be8` | Charts | moved here from a single screen, same value |
| `--color-chart-2` | `#10b981` | Charts | moved here from a single screen, same value |
| `--color-chart-3` | `#f59e0b` | Charts | moved here from a single screen, same value |
| `--color-chart-4` | `#8b5cf6` | Charts | moved here from a single screen, same value |
| `--color-chart-5` | `#ec4899` | Charts | moved here from a single screen, same value |
| `--color-chart-6` | `#06b6d4` | Charts | moved here from a single screen, same value |
| `--color-chart-7` | `#64748b` | Charts | moved here from a single screen, same value |
| `--color-chart-good` | `#059669` | Charts, better than before | moved here from a single screen, same value |
| `--color-chart-bad` | `#dc2626` | Charts, worse than before | moved here from a single screen, same value |
| `--color-chart-delayed` | `#d97706` | Charts, stage behind plan | moved here from a single screen, same value |
| `--color-chart-low` | `#9a3412` | Charts, quarter of a zone | moved here from a single screen, same value |
| `--color-chart-zone` | `#93c5fd` | Charts, zones of a plane | moved here from a single screen, same value |
| `--color-chart-rest` | `#94a3b8` | Charts, everything else | moved here from a single screen, same value |
| `--color-flow-dot` | `#c5ccd9` | Flow editors, dots of the ground | moved here from a single screen, same value |
| `--color-flow-line` | `#566072` | Flow editors, connecting line | moved here from a single screen, same value |
| `--color-flow-line-picked` | `#2c66dd` | Flow editors, chosen line | moved here from a single screen, same value |
| `--color-map-system` | `#3b5bdb` | Data model map, system module | moved here from a single screen, same value |
| `--color-map-made` | `#087f5b` | Data model map, made module | moved here from a single screen, same value |
| `--color-map-subform` | `#c2410c` | Data model map, subform | moved here from a single screen, same value |
| `--color-map-linking` | `#7048e8` | Data model map, linking module | moved here from a single screen, same value |
| `--color-map-history` | `#5c677d` | Data model map, history | moved here from a single screen, same value |
| `--color-map-line` | `#8592ab` | Data model map, line | moved here from a single screen, same value |
| `--color-map-frame` | `#1f3f94` | Data model map, label of a line | moved here from a single screen, same value |
| `--color-ribbon-future` | `#ddf8ec` | Activity ribbon, later | moved here from a single screen, same value |
| `--color-ribbon-future-text` | `#0b7a49` | Activity ribbon, later | moved here from a single screen, same value |
| `--color-ribbon-overdue` | `#fde4e4` | Activity ribbon, overdue | moved here from a single screen, same value |
| `--color-ribbon-overdue-text` | `#b91c1c` | Activity ribbon, overdue | moved here from a single screen, same value |
| `--color-ribbon-today` | `#fdeccf` | Activity ribbon, today | moved here from a single screen, same value |
| `--color-ribbon-today-text` | `#92400e` | Activity ribbon, today | moved here from a single screen, same value |
| `--color-approval-quiet` | `#66758a` | Approval lists, empty text | our own value, 4.5:1 on a panel |
| `--color-form-error` | `#c93634` | Forms, error text and the border of a refused field | moved here from a single screen, same value |
| `--color-chat-border` | `#e6e6e6` | Chat, lines and fields | moved here from a single screen, same value |
| `--color-chat-border-hover` | `#d9d9d9` | Chat, button under the pointer | moved here from a single screen, same value |
| `--color-chat-search-border-hover` | `#d0d0d0` | Chat, search button under the pointer | moved here from a single screen, same value |
| `--color-chat-hover` | `#f5f7fa` | Chat, row under the pointer | moved here from a single screen, same value |
| `--color-chat-accent` | `#0a79cc` | Chat, chosen tab and round button | moved here from a single screen, same value |
| `--color-chat-accent-hover` | `#086ab3` | Chat, round button under the pointer | moved here from a single screen, same value |
| `--color-chat-accent-text` | `#ffffff` | Chat, text on the accent | moved here from a single screen, same value |
| `--color-chat-accent-surface` | `#daebf7` | Chat, chosen tab | moved here from a single screen, same value |
| `--color-chat-tab` | `#f2f5f8` | Chat, tab | moved here from a single screen, same value |
| `--color-chat-tab-hover` | `#e5ebf1` | Chat, tab under the pointer | moved here from a single screen, same value |
| `--color-chat-card` | `#ffffff` | Chat, card of quick actions | moved here from a single screen, same value |
| `--color-chat-card-header` | `#f1f4f7` | Chat, card header | moved here from a single screen, same value |
| `--color-chat-ink-strong` | `#222222` | Chat, card title | moved here from a single screen, same value |
| `--color-chat-ink` | `#333333` | Chat, menu text | moved here from a single screen, same value |
| `--color-chat-ink-soft` | `#555555` | Chat, search button | moved here from a single screen, same value |
| `--color-chat-ink-faint` | `#69758a` | Chat empty-state text on the panel surface | contrast correction |
| `--color-chat-ink-muted` | `#999999` | Chat, unavailable action | moved here from a single screen, same value |
| `--color-chat-icon` | `#6b7a8c` | Chat, action icon | moved here from a single screen, same value |
| `--color-chat-icon-muted` | `#bbbbbb` | Chat, unavailable icon | moved here from a single screen, same value |
| `--color-chat-notice` | `#fdf5e8` | Chat, notice | moved here from a single screen, same value |
| `--color-chat-notice-text` | `#b7791f` | Chat, notice | moved here from a single screen, same value |
| `--color-chat-badge` | `#e53e3e` | Chat, count of unread | moved here from a single screen, same value |
| `--color-surface-muted` | `#f8f9fa` | View editor, quiet bands | moved here from a single screen, same value |
| `--color-switch-quiet` | `#c8cdd6` | Form switch that is off | moved here from a single screen, same value |
| `--color-field-soft` | `#f0f4ff` | Form, chosen part of a field | moved here from a single screen, same value |
| `--color-required-line` | `#ff3b30` | Web form dialog, mark of a required field | moved here from a single screen, same value |
| `--color-on-accent` | `#313949` | Text on an accent colour | moved here from a single screen, same value |
| `--color-map-label` | `#ffffff` | Data model map, edge around a label | moved here from a single screen, same value |
| `--color-help-tab` | `#ffa860` | Web forms, help tab | moved here from a single screen, same value |
| `--color-picture-pink` | `#ffa9bc` | Documents, drawing of an empty folder | moved here from a single screen, same value |
| `--color-illustration-line` | `#cbd5e1` | Drawings of empty pages, lines | moved here from a single screen, same value |
| `--color-illustration-fill` | `#e2e8f0` | Drawings of empty pages, plates | moved here from a single screen, same value |
| `--color-illustration-paper` | `#f8fafc` | Drawings of empty pages, paper | moved here from a single screen, same value |
| `--color-illustration-ink` | `#334155` | Drawings of empty pages, ink | moved here from a single screen, same value |
| `--color-illustration-quiet` | `#94a3b8` | Drawings of empty pages, quiet line | moved here from a single screen, same value |
| `--color-auth-title` | `#223458` | Account pages, title | moved here from a single screen, same value |
| `--color-auth-street` | `color-mix(in srgb, var(--color-rail-surface), var(--color-text-strong) 32%)` | Account pages, strip at the foot | moved here from a single screen, same value |
| `--color-choice-border` | `#ced0e1` | Radio buttons and switches that are off | moved here from a single screen, same value |
| `--color-switch-knob-off` | `#ffffff` | Knob of a switch that is off | moved here from a single screen, same value |
| `--color-calendar-all-day-label` | `#047857` | label of the all-day row of the calendar | the success colour; it was white on white before |
| `--color-sticky-yellow` | `#fff4b8` | ground of a yellow sticky note | moved here from a single screen, same value |
| `--color-sticky-orange` | `#ffe0c2` | ground of a orange sticky note | moved here from a single screen, same value |
| `--color-sticky-pink` | `#ffdbe7` | ground of a pink sticky note | moved here from a single screen, same value |
| `--color-sticky-purple` | `#eadfff` | ground of a purple sticky note | moved here from a single screen, same value |
| `--color-sticky-blue` | `#d9eafe` | ground of a blue sticky note | moved here from a single screen, same value |
| `--color-sticky-green` | `#d9f5dc` | ground of a green sticky note | moved here from a single screen, same value |
| `--color-sticky-gray` | `#eceef2` | ground of a gray sticky note | moved here from a single screen, same value |
| `--color-sticky-white` | `#ffffff` | ground of a white sticky note | moved here from a single screen, same value |
| `--size-setup-content-max-width` | `1287px` | Settings home centred grid width (99 px side margins at 1485 px) | measured |
| `--size-setup-card-icon` | `20px` | Settings home card title icon box | measured |
| `--size-setup-card-icon-gap` | `10px` | Settings home gap between card title icon and text | measured |
| `--size-setup-link-font` | `14px` | Settings home card link font size | measured |
| `--size-setup-link-pitch` | `31px` | Settings home card link row pitch | measured |
| `--size-calendar-rail-width` | `65px` | Calendar rail width | measured |
| `--size-calendar-heading-row-height` | `58px` | Calendar toolbar row height | measured |
| `--size-calendar-date-row-height` | `44px` | Calendar date strip row height | measured |
| `--size-calendar-date-title-font` | `18px` | Calendar date title font | measured |
| `--size-calendar-day-header-height` | `48px` | Calendar day header row height | measured |
| `--size-calendar-sidebar-width` | `260px` | Calendar left panel default width | measured |
| `--size-calendar-sidebar-max-width` | `360px` | Calendar left panel maximum width (+100 px) | measured |
| `--size-card-title-font` | `14px` | Dashboard and home page card title font size | measured |
| `--duration-card-controls` | `150ms` | Dashboard and home page card hover/focus control transition | measured |
| `--color-calendar-panel` | `#223458` | Calendar panel | measured |
| `--color-calendar-panel-border` | `#8794ae` | Calendar panel border | measured |
| `--color-calendar-panel-hover` | `#374d7f` | Calendar panel hover | measured |
| `--color-calendar-panel-active` | `#31446f` | Calendar panel active | measured |
| `--color-calendar-panel-text` | `#fff` | Calendar panel text | measured |
| `--color-calendar-panel-outside` | `#aab6cf` | Calendar panel outside | measured |
| `--color-calendar-panel-weekend` | `#ffb0b0` | Calendar panel weekend | measured |
| `--color-calendar-panel-weekend-outside` | `#d49ba5` | Calendar panel weekend outside | measured |
| `--color-calendar-view-active` | `#eeedff` | Calendar view active | measured |
| `--color-calendar-grid-shadow` | `#dbe4f9` | Calendar grid shadow | measured |
| `--color-calendar-month-entry-bg` | `#eef1fb` | Calendar month view entry background | measured |
| `--color-calendar-action-bg` | `#eef3ff` | Calendar action bg | measured |
| `--color-calendar-action-text` | `#394dc7` | Calendar action text | measured |
| `--color-calendar-overdue-bg` | `#fff0f2` | Calendar overdue bg | measured |
| `--color-calendar-working-hours` | `#8670dc` | Calendar working hours | measured |
| `--size-calendar-sidebar-inset` | `10px` | Calendar sidebar inset | measured |
| `--size-calendar-panel-heading-font` | `17px` | Calendar panel heading font | measured |
| `--size-calendar-panel-control` | `32px` | Calendar panel control | measured |
| `--size-calendar-navigation-button` | `30px` | Calendar navigation button | measured |
| `--size-calendar-mini-title-font` | `15px` | Calendar mini title font | measured |
| `--size-calendar-mini-row` | `35px` | Calendar mini row | measured |
| `--size-calendar-mini-day` | `34px` | Calendar mini day | measured |
| `--size-calendar-mini-underline` | `14px` | Calendar mini underline | measured |
| `--size-calendar-toolbar-inset` | `20px` | Calendar toolbar inset | measured |
| `--size-calendar-view-width` | `238px` | Calendar view width | measured |
| `--size-calendar-view-height` | `36px` | Calendar view height | measured |
| `--size-calendar-month-row` | `140px` | Calendar month row | measured |
| `--size-calendar-month-row-min` | `110px` | Calendar month row min | measured |
| `--size-calendar-month-number-top` | `10px` | Calendar month number top | measured |
| `--size-calendar-month-number-inset` | `16px` | Calendar month number inset | measured |
| `--size-calendar-month-day-offset` | `32px` | Calendar month day offset | measured |
| `--size-calendar-month-entry-height` | `24px` | Calendar month view entry single-line height | measured |
| `--size-calendar-month-entry-gap` | `2px` | Calendar month entry gap | measured |
| `--radius-calendar-month-entry` | `3px` | Calendar month entry | measured |
| `--size-calendar-month-day-font` | `14px` | Calendar month view cell day number font size | measured |
| `--size-calendar-month-time-font` | `12px` | Calendar month view entry right-aligned time font size | measured |
| `--size-calendar-month-more-width` | `84px` | Calendar month more width | measured |
| `--size-calendar-time-column` | `100px` | Calendar time column | measured |
| `--size-calendar-hour-height` | `74px` | Calendar hour height | measured |
| `--size-calendar-hour-font` | `13px` | Calendar hour font | measured |
| `--size-calendar-hour-tick` | `6px` | Calendar hour tick | measured |
| `--size-calendar-working-bar` | `4px` | Calendar working bar | measured |
| `--size-calendar-week-overdue-row` | `34px` | Calendar week overdue row | measured |
| `--size-calendar-overdue-chip` | `26px` | Calendar overdue chip | measured |
| `--size-calendar-all-day-tab-width` | `60px` | Calendar all day tab width | measured |
| `--size-calendar-all-day-tab-height` | `12px` | Calendar all day tab height | measured |
| `--size-calendar-all-day-tab-font` | `10px` | Calendar all day tab font | measured |
| `--size-home-logo-width` | `104px` | Home page heading company logo box width | measured |
| `--size-home-logo-height` | `46px` | Home page heading company logo box height | measured |
| `--size-home-welcome-font` | `20px` | Home page welcome heading font size | measured |
| `--size-home-switcher-width` | `200px` | Home page selector control width | measured |
| `--size-card-grid-gap` | `12px` | Home page and dashboard card grid gap | measured |
| `--size-card-kpi-font` | `24px` | Home page and dashboard KPI card primary number font size | measured |
| `--size-card-comparison-row-height` | `72px` | Comparison table row height for the four-row card table | measured |
| `--color-card-table-stripe` | `#f4f7fd` | Comparison table alternate row tint | measured |
| `--color-card-table-separator` | `#e2e6f0` | Comparison table vertical and horizontal cell separator | measured |
| `--size-card-loader-bar-width` | `4px` | Card loading indicator bar width | measured |
| `--size-card-loader-bar-height` | `18px` | Card loading indicator bar height | measured |
| `--duration-card-loader` | `900ms` | Card loading indicator bar motion cycle duration | measured |
| `--color-analytics-scope-pill` | `#e2e6f0` | Analytics board scope pill background | measured |
| `--color-target-meter-track` | `#e5e9f2` | Target meter light-grey track arc | measured |
| `--color-target-meter-below` | `#f68d2e` | Target meter reached arc when below target | measured |
| `--color-target-meter-needle` | `#313949` | Target meter needle fill | measured |
| `--color-target-bar-fill` | `#a7e8be` | Target bar light-green fill | measured |
| `--color-list-skeleton-bar` | `#dde4f0` | List loading skeleton grey-blue bar fill | measured |
| `--radius-analytics-control` | `4px` | Analytics heading selects and buttons corner radius | measured |
| `--size-analytics-control-height` | `32px` | Analytics heading controls height | measured |
| `--size-analytics-group-select-width` | `74px` | Analytics board group select width | measured |
| `--size-kpi-value-font` | `20px` | Analytics KPI card primary number font size | measured |
| `--size-kpi-change-font` | `14px` | Analytics KPI card change percent font size | measured |
| `--size-kpi-relative-font` | `13px` | Analytics KPI card previous-period line font size | measured |
| `--size-target-bar-height` | `60px` | Target bar fill height | measured |
| `--size-quotes-overview-height` | `32px` | Quotes list overview folded bar height | measured |
| `--size-booking-tile-label-font` | `14px` | Booking insights tile label font size | measured |
| `--size-booking-tile-value-font` | `18px` | Booking insights tile number font size | measured |
| `--size-list-skeleton-bar` | `12px` | List loading skeleton bar height | measured |
| `--size-list-skeleton-row-pitch` | `55px` | List loading skeleton row vertical pitch | measured |
| `--color-utility-icon` | `#414b63` | Shell controls and motion › utility icon | existing value |
| `--color-utility-help-start` | `#8a6be0` | Shell controls and motion › utility help start | existing value |
| `--color-utility-help-end` | `#6a5be8` | Shell controls and motion › utility help end | existing value |
| `--color-utility-help-shade` | `rgb(0 0 0 / 9%)` | Shell controls and motion › utility help shade | existing value |
| `--color-utility-help-active-shade` | `rgb(0 0 0 / 18%)` | Shell controls and motion › utility help active shade | existing value |
| `--color-utility-help-ink` | `#fff` | Shell controls and motion › utility help ink | existing value |
| `--color-reminders-header` | `#d54040` | Shell controls and motion › reminders header | existing value |
| `--color-reminders-header-ink` | `#fff` | Shell controls and motion › reminders header ink | existing value |
| `--color-shell-rail-folder` | `#8aabff` | Shell controls and motion › shell rail folder | existing value |
| `--color-shell-edge-blue` | `#6374f7` | Shell controls and motion › shell edge blue | existing value |
| `--color-shell-rail-reports` | `#ff849c` | Shell controls and motion › shell rail reports | existing value |
| `--color-shell-progress-segment` | `#c5d2ff` | Shell controls and motion › shell progress segment | existing value |
| `--color-shell-create-active` | `color-mix(in srgb, var(--color-primary) 18%, var(--color-surface))` | Shell controls and motion › shell create active | existing value |
| `--size-rail-width-max` | `320px` | Shell controls and motion › rail width max | existing value |
| `--size-rail-resize-hit` | `8px` | Shell controls and motion › rail resize hit | existing value |
| `--size-rail-folded-label` | `10px` | Shell controls and motion › rail folded label | existing value |
| `--stroke-rail-icon` | `1.75` | Shell controls and motion › rail icon | existing value |
| `--size-utility-chat-cell` | `95px` | Shell controls and motion › utility chat cell | existing value |
| `--size-utility-tool-cell` | `48px` | Shell controls and motion › utility tool cell | existing value |
| `--size-utility-tool-icon` | `18px` | Shell controls and motion › utility tool icon | existing value |
| `--size-utility-label` | `8px` | Shell controls and motion › utility label | existing value |
| `--size-utility-panel-height` | `408px` | Shell controls and motion › utility panel height | existing value |
| `--size-reminders-width` | `345px` | Shell controls and motion › reminders width | existing value |
| `--size-reminders-header` | `46px` | Shell controls and motion › reminders header | existing value |
| `--size-recent-items-width` | `300px` | Shell controls and motion › recent items width | existing value |
| `--size-accessibility-panel-width` | `400px` | Shell controls and motion › accessibility panel width | existing value |
| `--size-profile-panel-width` | `401px` | Shell controls and motion › profile panel width | existing value |
| `--size-profile-close` | `30px` | Shell controls and motion › profile close | existing value |
| `--size-shell-progress-height` | `3px` | Shell controls and motion › shell progress height | existing value |
| `--size-shell-progress-segment` | `25%` | Shell controls and motion › shell progress segment | existing value |
| `--duration-rail-toggle` | `0.2s` | Shell controls and motion › rail toggle | existing value |
| `--duration-rail-group` | `0.2s` | Shell controls and motion › rail group | existing value |
| `--duration-shell-app-menu` | `0.1s` | Shell controls and motion › shell app menu | existing value |
| `--duration-shell-control` | `0.3s` | Shell controls and motion › shell control | existing value |
| `--duration-shell-create-enter` | `0.4s` | Shell controls and motion › shell create enter | existing value |
| `--duration-shell-fade` | `0.2s` | Shell controls and motion › shell fade | existing value |
| `--duration-utility-slide` | `0.3s` | Shell controls and motion › utility slide | existing value |
| `--duration-recent-items-slide` | `0.6s` | Shell controls and motion › recent items slide | existing value |
| `--duration-profile-slide` | `0.5s` | Shell controls and motion › profile slide | existing value |
| `--duration-profile-overlay` | `0.15s` | Shell controls and motion › profile overlay | existing value |
| `--duration-shell-progress` | `1.5s` | Shell controls and motion › shell progress | existing value |
| `--delay-shell-progress` | `0.2s` | Shell controls and motion › shell progress | existing value |
| `--shadow-reminders` | `0 1px 16px rgb(0 0 0 / 30%)` | Shell controls and motion › reminders | existing value |
| `--shadow-popup` | `0 2px 8px rgb(0 0 0 / 15%)` | Popup | measured |
| `--shadow-popup-strong` | `0 2px 8px rgb(0 0 0 / 30%)` | Popup strong | measured |
| `--radius-popup-button` | `4px` | Popup button | measured |
| `--radius-create-menu-panel` | `10px` | Create menu panel | measured |
| `--radius-switch-track` | `10px` | Switch track | measured |
| `--size-popover-view-types-width` | `210px` | Popover view types width | measured |
| `--size-view-types-menu-icon` | `18px` | View types menu icon | measured |
| `--size-list-phone-icon` | `14px` | List phone icon | measured |
| `--size-list-phone-icon-gap` | `8px` | List phone icon gap | measured |
| `--size-button-split-padding-start` | `14px` | Button split padding start | measured |
| `--size-button-split-padding-end` | `10px` | Button split padding end | measured |
| `--size-popup-button-padding-inline` | `12px` | Popup button padding inline | measured |
| `--tracking-form-cancel-tr` | `0.25px` | Form cancel tr | measured |
| `--size-list-actions-item-padding-inline` | `20px` | List actions item padding inline | measured |
| `--size-settings-menu-item-padding-inline` | `10px` | Settings menu item padding inline | measured |
| `--size-settings-menu-icon-gap` | `9px` | Settings menu icon gap | measured |
| `--size-settings-menu-notch` | `8px` | Settings menu notch | measured |
| `--size-views-menu-entry-inset` | `26px` | Views menu entry inset | measured |
| `--text-views-group-heading` | `13px` | Views group heading | measured |
| `--size-views-menu-max-height` | `480px` | Views menu max height | measured |
| `--size-create-menu-right-icon` | `16px` | Create menu right icon | measured |
| `--size-create-menu-divider-inset` | `15px` | Create menu divider inset | measured |
| `--size-switch-width` | `30px` | Switch width | measured |
| `--size-switch-height` | `18px` | Switch height | measured |
| `--size-form-switch-inset-top` | `9px` | Form switch inset top | measured |

### Measured values that carry no token

These are in the Visual layout section but are not tokens, with the reason for each. They are not
gaps in the table above.

- **CSS line-height of every style.** The Type summary marks it "not measurable from capture" for
  all twelve styles, because each label appears on a single line. No `--leading-*` token exists.
- **Shadow blur, spread and opacity.** The utility strip ("about 7 px above it, from `#FEFEFE` to
  about `#E7E7E7` over white") and the More Actions menu both say the parameters are not measurable
  from capture, so the three `--shadow-*` tokens keep their skeleton values.
- **The dimmed surfaces `#989CA4` and `#293651`.** They are the result of `--color-overlay` at
  approx. 50% over `--color-surface` and `--color-rail-surface`. Compositing the tokens reproduces
  `#989CA4` exactly and lands one step away from `#293651` (`#2A3751`), which is what the spec's
  "approx. 50%" allows, so neither needs a token of its own.
- **The 1 px width of every measured rule.** The top-bar lower rule, the rail divider, the local
  Search border, the menu edge, the menu dividers and the quick-create border are all 1 px, which is
  the width Tailwind's `border` already gives.
- **The absence of a rail border.** "sharp edge at x 320, with no distinct right border" is a note
  for the shell, not a value.
- **Other positions and viewport-derived bounds.** Except for the derived shell offsets above, the teamspace divider is at
  y 277-278, the selector row at y 289-313, the local Search at y 324-354, the Sales heading is
  centred at y 377, Activities is near y 601 and Integrations near y 729, the open menu is 187 high
  with a notch reaching x 322 and dividers at y 389 and y 430, the main content is 1150 x 757, and
  the strip clusters are "five roughly 58 px slots" and "roughly 49 px icon cells". These are
  coordinates of one 1470 x 835 viewport or content-driven results, not reusable metrics. The
  utility strip itself is `later` scope.
- **Global search panel and input geometry**, "about 808.5 x 675" and "about 788 x 40". The feature
  is `later` scope, the spec says only geometry is in scope, and both boxes are viewport
  coordinates rather than design metrics.
- **Glyph-only icon bounds.** The Hide Menu icon ("approx. 18 x 16", with "no labelled button box")
  and the overflow trigger glyph ("approx. 14 x 4") are artwork we redraw from our own icon set, so
  only their control boxes are tokenized. The implied label gaps of the nested link (x 64 to x 78)
  and the group heading (x 35 to x 48) are not stated as values.
- **Menu bands "between dividers about 40 px high"**, whose "row-box heights are **not measurable
  from capture**".

The list spec (`research/specs/list-views.md`, Visual layout) also measures values that carry no
token:

- **Ranges.** Toolbar gaps are "8–12 px" (Toolbar). View edit form inner padding is "28–32 px"
  (View edit form). The checkbox corner is "2–3 px"; `--radius-sm` keeps the 2 px end of that range
  and the range is not a second token.
- **Positions.** Filter-panel and table origins, column edges, the checkbox at x 623–638, the split
  divider at x=1362, View Settings at x 1414–1454, and the ribbon's x/y are coordinates of one
  1470 × 835 capture.
- **The records table "width about 908 px"** (Records table). It is the visible width in that
  viewport, not a reusable metric.
- **The 35 px white band** inside the table header. It is the 37 px header (`--size-list-header-height`)
  minus the 2 px bottom border (`--size-list-header-border`).
- **The first data row at 53 px.** Both captures measure that first row at 53 px. Repeating
  single-line rows are 36 px and repeat every 37 px; repeating two-line rows are 54 px
  (`--size-list-row-pad` twice plus `--size-list-line-height` twice). 53 px is a
  single-capture exception, not a second row height.
- **The 57 px empty band.** It is `--size-list-empty-offset` plus `--size-list-line-height`
  plus `--size-list-row-pad`.
- **Individual widths of the two leading cells.** They "together span 100 px" and "the header shows
  no divider between them, so their individual widths are not measurable."
- **1 px rules in the list.** Search outline, panel and table outline, row separator, header
  dividers, footer lines, the split divider and the ellipsis border are 1 px, which Tailwind's
  `border` already gives. The 2 px checkbox outline and the 2 px header rule are tokenized because
  they are not 1 px.
- **Activity ribbon.** Pale `#FFECEC` fill, activity icon `#FF5D5A` (about 11 × 12 px), date text
  `#F14949`, and the 72 × 24 px notched ribbon that starts 11 px inside the badge strip. The ribbon
  component belongs to the Activities module; its colours and size become tokens then.
- **Soft shadows without parameters.** View options, import/actions and settings popovers say only
  "soft shadow" or "shadow".
- **Colours stated without a hex.** "hovered row pale blue", "disabled view-menu entries are muted
  gray", and the Manage Columns "dark translucent scrim".
- **Sort By glyph band.** "glyphs at x 444.5–489.5, y 162–174.5" is ink, not a DOM box, so it is
  not a size token. `--size-popover-sort-label-gap` is the gap that places the label above the
  selector; the rendered ink top is measured from our own screenshot.
- **Second selector's initial fill.** "a `#F5F6F8` fill and a 1 px `#D2D9F1` border" was captured,
  but "whether it is disabled until a field is chosen was not captured", so neither colour is a
  token and the control is not drawn that way.

### Contrast notes

The related-card Attach and Add Campaigns actions keep the measured `--color-primary` text on
`--color-primary-subtle` (4.18:1, below the 4.5:1 AA text minimum), from
`record-detail.md` › Related-list card › Card shell. Per ADR 0003 §8 this
measured pair is retained and reported for the board decision. Add Campaigns
is independently confirmed in Existing-capture button measurements.
The gallery axe scan excludes only `span[data-related-action-label]` for this
measured pair (ADR 0003 §8); the surrounding buttons stay in the scan.

ADR 0003 §8 requires WCAG 2.1 AA: 4.5:1 for text and 3:1 for the non-text parts of a control. The
ratios below are computed from the token values with the WCAG relative-luminance formula.

Measured pairs that reach AA:

| Pair | Ratio |
| --- | --- |
| `--color-text-strong` on `--color-surface` | 16.11:1 |
| `--color-text` on `--color-surface` | 11.59:1 |
| `--color-text` on `--color-surface-selected` | 10.51:1 |
| `--color-text` on `--color-bg` | 10.26:1 |
| `--color-text` on `--color-surface-active` | 10.17:1 |
| `--color-rail-item-active-text` on `--color-rail-item-active` | 9.60:1 |
| `--color-rail-text` on `--color-rail-surface` | 7.58:1 |
| `--color-text-muted` on `--color-surface` | 5.13:1 |
| `--color-primary` on `--color-surface` | 4.69:1 |
| `--color-primary-text` on `--color-primary-gradient-end` | 7.17:1 |
| `--color-primary-text` on `--color-primary` | 4.69:1 |
| `--color-primary` on `--color-primary-subtle` | 4.18:1, non-text |
| `--color-text-muted` on `--color-surface-hover` | 4.65:1 |
| `--color-text-muted` on `--color-bg` | 4.54:1 |
| `--color-rail-icon` on `--color-rail-surface` | 3.57:1, non-text |
| `--color-focus-ring` on `--color-surface` | 4.69:1, non-text |

Measured pairs that stay below AA. Their values are kept exactly as measured and no check is
disabled. The board decided on 2026-10-04 that placeholder text and separator lines keep the
measured look; ADR 0003 §8 records that exception and its limits.

Board decision of 2026-10-11 (Module 1 gate): every pair in this table stays as measured, no
value is changed now, and the board looks at the list again at the end of the project. A pair
measured below AA in a later module is added to this table without a new decision.

| Pair | Ratio | Where the reference uses it |
| --- | --- | --- |
| `--color-text-placeholder` `#8c91ab` on `--color-bg` `#eef1f9` | 2.75:1 | Top bar/global search › Footprint › "placeholder approx. 14 px regular, `#8C91AB` approx." |
| `--color-text-placeholder` `#8c91ab` on `--color-surface` | 3.11:1 | Global search placeholder on a panel; record-detail.md › Timeline filter › All Users placeholder |
| `--color-rail-placeholder` `#7a859b` on `--color-rail-surface` | 3.33:1 | Rail/local Search › Input box › "`#7A859B` approx." |
| `--color-primary` on `--color-bg` | 4.15:1 | The primary colour is measured as an icon, a border and an outline, never as text on the page surface. list-views.md › Text roles measures Lead Name and Email in the body colour even when linked ("rather than the blue action color"), so there is no separate link token |
| `--color-text-disabled` `#b5b8be` on `--color-surface` | 1.99:1 | list-views.md › Text roles › "disabled pagination text/icon about `#B5B8BE`"; Selected / disabled › "Disabled pagination arrows about `#B5B8BE`" |
| `--color-text-empty` `#8b9ab9` on `--color-surface` | 2.83:1 | list-views.md › Empty view › "message in #8B9AB9"; record-detail.md › Timeline filter › All Modules and All Sources placeholders |
| `--color-primary-text` `#ffffff` on `--color-primary-gradient-start` `#5767f6` | 4.49:1 | list-views.md › Create and action buttons › "vertical gradient `#5767F6` at top to `#154EC5` at bottom, white `#FFFFFF` label". The darker end of the same gradient passes at 7.17:1 |
| `--color-primary-text` `#ffffff` on `--color-primary-disabled` `#adb3ee` | 2.01:1 | list-views.md › Sort popover › "flat `#ADB3EE` fill and a white `#FFFFFF` label". Disabled controls are inactive text; the fill stays as measured |
| `--color-popover-sort-border` `#ced0e1` on `--color-surface` | 1.53:1 | list-views.md › Sort popover › "1 px `#CED0E1` border" |
| `--color-control-border` `#c5c4d3` on `--color-surface` | 1.72:1 | list-views.md › Surface and line colors › "filter search outline and unchecked checkbox border `#C5C4D3`" |
| `--color-button-border` `#d5d8e9` on `--color-button-gradient-start` `#fefefe` | 1.40:1 | list-views.md › Create and action buttons › "1 px `#D5D8E9` border" and "from `#FEFEFE` at top" |
| `--color-button-border` `#d5d8e9` on `--color-button-gradient-end` `#f2f1f8` | 1.26:1 | list-views.md › Create and action buttons › "to `#F2F1F8` at bottom" |
| `--color-primary-divider` `#c3c8f4` on `--color-primary-gradient-start` `#5767f6` | 2.76:1 | list-views.md › Create and action buttons › "1 px `#C3C8F4` divider" |
| `--color-panel-border` `#dcdbee` on `--color-surface` | 1.36:1 | list-views.md › Surface and line colors › "panel and table outline 1 px `#DCDBEE`" |
| `--color-row-separator` `#edf0f4` on `--color-surface` | 1.14:1 | list-views.md › Surface and line colors › "horizontal row separators 1 px `#EDF0F4`" |

`text-primary` is only rendered on a panel. On the page surface, on `--color-primary-subtle` and on
a tint of itself, primary-coloured text is `--color-primary-hover` (5.26:1 or more), and the label of
a success badge is `--color-success-hover`. A link inside a sentence is underlined at all times.
`--color-accent-blue` (3.77:1) is for icons; text is `text-primary`. The three placeholder rows fall under the ADR 0003 §8
exception: the tokens are used only for the placeholder of a real input and for the empty-value
text of a selection control where the spec measures that ink (record-detail.md › Composite inputs:
the empty Salutation prefix, 3.11:1 on a panel). The scan leaves out only the element that holds
that text (`[data-part=empty-value]`); the trigger around it stays in the scan. The last row does not:
primary-coloured text needs `--color-surface` behind it. In the list, Lead Name and Email stay on
`--color-text` when they are links (Text roles), so `--color-primary` is not a link colour there
either. It is the active presentation glyph on `--color-primary-subtle` (4.18:1, non-text).

Separators sit below the 3:1 non-text ratio and stay as measured under the same exception:
`--color-border` on a panel (1.53:1), `--color-topbar-border` on the top bar (1.36:1) and
`--color-rail-border` on the rail (1.90:1). They divide regions rather than identify a control, and
the skeleton border they replace was no darker (1.47:1). A border that outlines a control is not
covered by the exception.

The list rows in the table above are newly measured, so the placeholder and separator exceptions do
not cover them. Their values stay as measured. `--color-panel-border` and `--color-row-separator`
divide regions. `--color-control-border`, `--color-button-border` and `--color-primary-divider`
outline or split a control, and `--color-text-disabled`, `--color-text-empty` plus the white label on
`--color-primary-gradient-start` (4.49:1) are text. The board decides under the one-to-one look
rule; the CTO carries the list to the module gate.

## List chrome primitive composition

`SplitButton` composes a primary button or link, an optional 1 px token divider and a
separately named More menu trigger. Its item contract is `MenuAction` from `menu.tsx`.
Empty items omit both the divider and arrow. The `split-button` gallery and component
keyboard tests cover both trigger parts, plain creation and link navigation.

Button primary and secondary variants use the measured vertical gradients from the
**Create and action buttons** row of `list-views.md`, retaining existing hover/pressed
fills. A disabled primary button uses the flat `--color-primary-disabled` fill at full
opacity, with the same white label, instead of a faded copy of the enabled gradient. `toolbar`, `listToolbar`, `splitPrimary`, `splitArrow`, `actions`, `listFilter` and `listIcon` sizes consume the existing
`--size-button-*` values in the source table. `Menu.width` (`create`/`actions`/`settings`/`columnOptions`) consumes
`--size-popover-import-width`/`--size-popover-actions-width` from **Create More / Actions
menus**, `--size-popover-settings-width` from the **View Settings popover** row and
`--size-popover-column-options-width` from **Column options menu**. `Menu.placement`
overrides the popover anchor side; menus keep `bottom end` unless the caller passes it.
`Menu.shouldCloseOnInteractOutside` is forwarded to the popover so a nested submenu that
portals outside its parent does not dismiss it. `SubmenuTrigger` (React Aria's) and
`Submenu` compose that nested layer: the trigger's first child is the row and its second is
the submenu popover, which takes its placement from the trigger and sizes to its rows — the
spec measures the parent popover only. `Popover.hideTitle` keeps an accessible title without a visible heading;
`contentClassName` permits the fixed compact Sort layout. No token value is duplicated.


## Searchable select primitive

`SearchableSelect({ label, variant, valueText, options, optionKey, optionText, selectedKey, onSelect,
searchLabel, panelTitle, children })` is a single-choice selector whose option panel carries a
search field above the list. It loads no data, never sorts the options it is given, and filters
them by `optionText` case-insensitively; with no match the list is empty and no message is drawn.
Choosing an option reports it and closes the panel. Every opening starts with an empty search
field. `offset` places the panel against the trigger (a negative value overlaps the trigger's
border), `searchClassName` classes the band that holds the search field, and
`TextField.size="fill"` makes the input span that band instead of the filter search width token.
`variant` is the trigger's text role and matches `Select`'s: `sort` marks the trigger with
`record-control-sort` (typography.md › List and detail text roles › Sort dialog field selector
value); the default keeps the shared record-control appearance. Rows are the caller's
`SelectItem`s, so the shared option appearance stays in one place. Its
`/dev/ui` gallery is the searchable-select region; the component tests cover order preservation,
filtering, the empty list, the choice, the reset and the marked row. The first consumer is the
Sort By field dropdown (`components/records/list/sort-popover.tsx`), whose panel, band and list
sizes come from the Sort By field dropdown tokens.

## Alphabet filter primitive

`AlphabetFilter({ label, value, onChange, className })` (`alphabet-filter.tsx`) is the
single-choice alphabetical filter: a text control that shows the current choice — `All` while
`value` is null, otherwise the letter — and opens a scrollable list of 27 options, `All` first
and then A to Z, in that order. Choosing reports the letter, or null for `All`, and closes the
list; Escape and an outside click close it without reporting. It loads no data and filters
nothing itself: the caller owns the choice.

`list-views.md` → Layout → Visual layout → **All alphabet dropdown** gives the panel geometry:
the 59 × 412 px outer box (`--size-popover-alphabet-width`/`-height`), the approx 6 px padding
around the rows (`--size-popover-alphabet-inset`), the 45 × 23 px rows
(`--size-popover-alphabet-row-width`/`-height`) and the scroll — 27 rows do not fit the visible
height. Border, surface and shadow come from the shared popover chrome, so the panel uses
`--color-border` (`#CED0E1`), `--color-surface` and the existing soft shadow. The
selected/hovered row fill is `--color-surface-selected`, selected text `--color-primary`,
unselected text `--color-text`; the selected row carries no marker glyph, only `aria-selected`.

**Interim** (not observed, not measured):

- The closed control. It is the shared listbox trigger pattern with existing tokens only: the
  Table column header text role (`--text-md`, `--font-weight-normal`, `--color-text-strong`),
  `--size-list-filter-row-padding` inline padding, `--color-surface-hover`/`-pressed` fills and
  an inset `--color-focus-ring` edge (the header cell clips its content). No width or height
  token is invented for it.
- Row ink position inside the 45 px row and the row corner radius are not measured: the text is
  left-aligned on the row edge and the rows are square, matching the neighbouring value lists.
- Row type has no row in `typography.md` → List and detail text roles. Nearest neighbour is the
  list-value role already used for the operator and value lists (Status stage value,
  `--text-sm` + `--font-weight-normal`); recorded as a deviation.

`/dev/ui` does not demo it on its own; its consumers are the record table header
(`components/records/list/record-table.tsx`) and the Leads list page, and
`e2e/leads-list.spec.ts` measures the panel.

## Record detail extensions

Record-specific button, menu and tab appearances preserve the measured detail values.
Shared tokens used here: panel border, surface, background, text, strong text, button
border, primary gradient start, surface-active rail selection, surface-hover menu row,
menu row height (30px), nested rail pitch (32px), space-3 (12px), radius-md (6px).
Source: record-detail.md › Layout › Visual layout › Record page / More Options menu.

## Field filter primitive additions

- `Checkbox.variant="filter"` uses the measured 15px, 2px-border checked box;
  other checkbox variants keep their current sizing.
- `Select.variant="filter"` and `SelectItem.variant="filter"` provide a compact
  selector and measured operator list; default Select stays unchanged.
- `MultiSelect({ label, placeholder, options, value, onChange })` searches local
  `{ id, label }` options and emits multiple IDs. Arrow keys navigate the list,
  Space toggles an option, Escape dismisses, and selected IDs survive search.
  It loads no data. Its open appearance is Interim, using existing popup tokens.

These compact controls use the neighboring Status stage value typography role
(`--text-sm`, `--font-weight-normal`); no operator typography role is measured.

The measured Clear All ink `#a0a8b8` on white is below AA. It remains at the
reference value under ADR 0003 §8's newly measured pair workflow and is reported
to CTO for the Module 1 board decision. This is not covered by the placeholder
exception: the browser scan excludes only the text span, retaining its button.

## Status ribbon picklist menu

`PicklistMenu` owns the React Aria dialog, search and single-selection menu.
Search receives focus; Arrow Down/Up enters the list, Enter selects, Escape or
outside interaction closes and restores trigger focus. Groups are nonselectable
section headers. All strings and stored values come from props.

Measured status pairs also stay at their reference values: current-stage text
`#5464F2` on `#EEEFFC` is 4.10:1, and the terminal icon `#FF5D5A` on `#FFECEC`
is 2.65:1. They are below the AA text/control thresholds and are not covered by
the placeholder/separator exception in ADR 0003 §8. No accessibility check is
disabled. The CTO must carry these pairs to the board at the module gate.

## Table scroll container

`Table`'s wrapper is the only scroll container of its rows: it carries `overflow-auto` together
with paint containment (`contain-paint`). A table whose min-content width is larger than the
space left of it then scrolls inside that wrapper and nothing else. Without containment Chromium
keeps the wrapper scrollable *and* still adds the clipped spill to the document, so a narrow
screen gets a horizontal page range and the top bar and the rail slide sideways with it
(MEP-211). Overlays opened from a cell, such as the role menu and the remove confirmation, are
rendered in a portal outside the wrapper, so containment clips neither them nor the focus rings
inside the rows. `e2e/table-overflow.spec.ts` measures both the document range and the
container's own scroll at a narrow viewport and at the measured desktop viewport.

### Filter value list tokens

Source: `research/specs/list-views.md` → Visual layout (Boolean filter value
dropdown, Picklist filter multi-select popover, Owner selector popover, Currency
range filter inputs) and Value list structures.

| Token | Value | Measured role |
| --- | --- | --- |

## Global search primitives

`SearchLayer` composes the React Aria modal overlay and dialog for a top-centered
search layer. Outside interaction and Escape dismiss it; React Aria contains focus
and restores the trigger. `TextField.variant="search"` supplies an unbordered query
inside its caller's shared selector/query frame, including prefix content for the
Record Name badge. Both use existing tokens; geometry is interim under Module 2's
visual parity rule. Existing text-field variants are unchanged.


### Choice panel sizing

`RecordChoice` uses the trigger as a minimum rather than a fixed width. Ordinary
lists grow to their content; searchable/owner lists have separate measured minimum
widths. Prefix controls keep their trigger geometry without locking the panel.
React Aria flips/shifts overlays at viewport edges; panel widths are also capped
by a viewport inset. Ordinary choice labels wrap at the cap. Owner name/email lines retain the reference
ellipsis for unusually long values. Owner rows retain the avatar, name, secondary email and selected check.

`Select`, `ComboBox`, and `SearchableSelect` use the selection panel boundary;
filter multi-select and sort panels retain their measured widths. Generic popovers
receive only a viewport cap, with no new minimum width. Lookup search windows
remain dialogs. See `docs/choice-panel-audit.md` for coverage and evidence gaps.
