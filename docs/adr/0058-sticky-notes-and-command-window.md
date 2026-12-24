# ADR 0058 — Sticky notes and the command window

- Status: accepted
- Date: 2026-12-24
- Scope: the "Sticky Notes" and "Commands" buttons of the bottom bar; the page "Command" of client scripts.

## Context

The reference CRM keeps small personal notes over its pages and opens a window of commands with C C. Its public help describes the text tools, sizes, colours, the reminder and the limits of the notes (20 notes, 2,000 characters), and commands that administrators write as client scripts (at most 30) and to which each person gives keys. How notes are moved and what a minimised note looks like is not described.

## Decision

1. **Notes belong to one membership.** `sticky_notes` holds text, colour, place, size and state, so a note looks the same in every browser. Every statement names the owner; there is no way to read the note of another person, also not for administrators. The notes go with the membership.
2. **Saved by themselves.** A pause in typing or moving is saved. A text names the revision it was made from; when another window was faster, the person chooses between the two texts.
3. **Place.** Notes lie over the page and below the bottom bar, the reminder window and every dialog. They are drawn inside the window when it is smaller than the one they were placed in; the stored place does not change by that. A minimised note leaves the page and waits in the list of the button.
4. **Reminder.** A job reminds the owner in the bell and at the button, and by e-mail through the owner's connected mail account. Without one the bell says that no e-mail was sent. A sandbox reminds nobody.
5. **The window runs commands.** Like the reference it offers only the commands of the organization, once something is typed. Menu, settings, forms, records and recent entries are off behind one switch, `OFFERED.everything` in `modules/command-window/entries.ts`; points 6 and 9 describe them. Switched on, the window finds and decides nothing: it offers the menu, settings pages, forms and records the person may open, with the same rules as menu, settings list and search. The page behind an entry checks again.
6. **Both languages.** An entry is found by its names in Turkish and in English and by its older names, with the letters folded as in every search of the application.
7. **Commands are client scripts** with the page `command` and the event `run`, without a module. They run in the sandbox of ADR 0034, only when started, one at a time, and are told which page is open. Their requests carry the rights of the person.
8. **Keys** are one to three letters or digits pressed one after the other, never with a modifier key, so that nothing of the browser or a screen reader is taken. They rest in fields, menus, lists and windows, and each person can switch them off. A shortcut that contains another one, or C C, is refused. Switching off or deleting a command removes its keys for everybody.
9. **Recent commands** are kept for each person as the names of entries, at most eight, never as records.

## Consequences

- Erasing a person deletes the notes of everybody that name them; a note is not worth more than the request.
- Notes and what people keep for the window do not go into a sandbox. The commands do, with the other client scripts.
- Notes are not linked to records.
