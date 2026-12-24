/** Other parts of the page ask for sticky notes with this event; the bottom bar answers. */
export const STICKY_NOTES_EVENT = "crm:sticky-notes";

export type StickyNotesRequest =
  | { action: "create" }
  | { action: "list" }
  /** Shows one note, also a minimised one. */
  | { action: "open"; id: string };

export const askStickyNotes = (request: StickyNotesRequest) =>
  window.dispatchEvent(new CustomEvent(STICKY_NOTES_EVENT, { detail: request }));
