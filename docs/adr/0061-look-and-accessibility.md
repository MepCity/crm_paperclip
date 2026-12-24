# ADR 0061 — Look and accessibility of one person

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0003](0003-ui-foundations.md), [ADR 0014](0014-interface-internationalization.md)

Each person chooses how the pages look (day, night or automatic, side menu, theme colour) and how
they read, move and answer to the keyboard. The choices come from the reference's public help
pages; what they leave open is marked "guess".

## Storage

`users.display_settings` holds only what differs from the standard. It belongs to the person, not to
an organization, like the language. `src/lib/display/model.ts` names every setting with its values and
its standard; an unknown value counts as the standard, so an older version can read a newer row.
`PUT /api/personal-settings/display` merges a change in the database, so two tabs or devices do not
undo each other's choices. `null` returns a setting to the standard.

## On the page

The root layout writes the choices as attributes on `<html>` on the server, before the first paint.
Without a choice there is no attribute, and no rule of `themes.css` applies: the day look is the one
measured in `tokens.css`. `DisplayProvider` follows changes: at once here, through a
`BroadcastChannel` in other tabs, and with the next refresh (a window that gets the focus asks for
one) on other devices.

Addresses for people outside (sign-in, invitation, portal, web forms, booking) keep the standard look.

## Colours

- Every colour token has a day and a night value in `themes.css`: `light-dark(day, night)`, and
  `color-scheme` picks one. A new token needs both; `themes.test.ts` asks for them.
- The same test holds the texts and controls to WCAG AA for the night and for every theme colour.
- `data-paper` keeps the day for what a reader outside will see on white: printed sheets, templates,
  the message that is being written. `data-written` does so only when the author chose a colour.
- Print and PDF are always light.
- By night a filled button is light with dark letters. White is never written on a colour token; use
  `text-primary-text`, `text-danger-text` or `text-success-text`.

## Accessibility

| Subject | Rule |
| --- | --- |
| Shortcuts | Off by default. One to three keys after each other, ignored while somebody types. They press the control that carries `data-shortcut`, so a right that hides the button also takes the key away |
| Keys of the command window | They win ([ADR 0058](0058-sticky-notes-and-command-window.md)): both places refuse keys that clash, and an action whose keys already did is silent while the window has its keys on |
| Keys of the browser | Refused, as are keys that another action uses or begins with |
| Visit every control | A browser gives a control that is off no keyboard; an invisible stand-in with its name takes its place |
| Flash | Two slow flashes, below the three a second of WCAG 2.3.1 |
| Reading focus | Sizes of the small, medium and large window are a guess |
| Theme colours | The reference shows thirteen without names; names and shades are a guess |
| Contrast | No page offers it (`OFFERS_CONTRAST`); who chose it before keeps it until "Reset to default" |
| Live preview | Shows a choice on the page without keeping it; "Apply" keeps it |
| Error colours | The reference shows 22 without names; names and shades are a guess |
| Text size, contrast | Kept in the browser before; taken over once at the first visit |

Left out: the voice assistant (needs an outside service).
