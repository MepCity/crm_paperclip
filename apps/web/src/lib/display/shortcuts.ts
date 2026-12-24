/** Keyboard shortcuts (ADR 0061): one to three keys pressed after each other, `z /` or `ctrl+s`. */

export const SHORTCUT_GROUPS = {
  general: ["search", "showShortcuts", "createRecord", "landmarks"],
  form: ["save", "saveAndNew"],
  record: ["edit", "sendEmail"],
  tabs: ["home"],
} as const;
export type ShortcutAction =
  | (typeof SHORTCUT_GROUPS)[keyof typeof SHORTCUT_GROUPS][number]
  | `tab:${string}`;

export const STANDARD_KEYS: Readonly<Record<string, string>> = {
  search: "/",
  showShortcuts: "z /",
  createRecord: "z c",
  landmarks: "shift+l",
  save: "ctrl+s",
  saveAndNew: "ctrl+shift+s",
  edit: "z e",
  sendEmail: "z m",
  home: "z h",
  "tab:Tasks": "z t",
  "tab:Events": "z v",
};
/** The keys can change, but Home always has some. */
export const NEVER_EMPTY = "home";
export const MOST_TABS = 25;
/** How long the next key of a sequence may take. */
export const PAUSE_MS = 1500;

/** Actions with their keys: the person's own over the standard ones. */
export const keysInUse = (own: Readonly<Record<string, string>>): Record<string, string> => ({
  ...STANDARD_KEYS,
  ...own,
});

type KeyPress = Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey">;

const NAMED: Readonly<Record<string, string>> = { " ": "space", "+": "plus" };

/** One pressed key as text; null for a modifier alone. Command counts as Ctrl. */
export function pressOf(event: KeyPress): string | null {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph", "Dead", "Unidentified"].includes(event.key))
    return null;
  // A Turkish keyboard with Caps Lock or Shift gives İ or I for the same key.
  const key = NAMED[event.key] ?? event.key.replace("İ", "i").toLowerCase();
  const command = event.ctrlKey || event.metaKey;
  // Shift is part of a character such as "/" or "?", not a key of its own.
  const shift = event.shiftKey && (command || event.altKey || /^[a-zçğıöşü]$|^.{2,}$/.test(key));
  return [command && "ctrl", event.altKey && "alt", shift && "shift", key]
    .filter(Boolean)
    .join("+");
}

/** Follows the keys that are pressed; answers the action whose keys are complete. */
export function createMatcher(keys: () => Readonly<Record<string, string>>) {
  let pressed: string[] = [];
  let last = 0;
  return {
    press(press: string, now: number): { action: string | null; waiting: boolean } {
      pressed = now - last > PAUSE_MS ? [press] : [...pressed, press];
      last = now;
      const wanted = Object.entries(keys()).filter(([, one]) => one);
      // A wrong key starts over, and may itself be the first key of another shortcut.
      while (pressed.length) {
        const text = pressed.join(" ");
        const hit = wanted.find(([, one]) => one === text);
        if (hit) {
          pressed = [];
          return { action: hit[0], waiting: false };
        }
        if (wanted.some(([, one]) => one.startsWith(`${text} `)))
          return { action: null, waiting: true };
        pressed = pressed.slice(1);
      }
      return { action: null, waiting: false };
    },
    clear() {
      pressed = [];
    },
  };
}

/** The action that already has these keys, or whose keys begin with them, or the other way. */
export function conflictOf(
  keys: Readonly<Record<string, string>>,
  action: string,
  wanted: string,
): string | null {
  if (!wanted) return null;
  const found = Object.entries(keys).find(
    ([other, one]) =>
      other !== action &&
      one &&
      (one === wanted || one.startsWith(`${wanted} `) || wanted.startsWith(`${one} `)),
  );
  return found?.[0] ?? null;
}

/** Keys the browser or the computer takes for itself. */
export const isReserved = (keys: string): boolean =>
  keys.split(" ").some(
    (one) =>
      /^(ctrl\+)(w|t|n|q|r|l|c|v|x|a|z|p|f|tab|space|shift\+(t|n|w))$/.test(one) ||
      // The page says to zoom with these; without them a person may not be able to read it.
      /^ctrl\+(shift\+)?(plus|[-=_]|\d)$/.test(one) ||
      /^(alt\+)?(tab|escape|enter|f\d+)$/.test(one) ||
      // They press the button that has the keyboard and scroll the page.
      /^(shift\+)?(space|arrow\w+|page(up|down)|end|home)$/.test(one),
  );

/** Keys as they are printed, such as `Ctrl + S`. */
export const keyNames = (keys: string): string[][] =>
  keys
    ? keys
        .split(" ")
        .map((press) =>
          press
            .split("+")
            .map((one) =>
              one === "plus"
                ? "+"
                : one.length === 1
                  ? one.toUpperCase()
                  : one[0]?.toUpperCase() + one.slice(1),
            ),
        )
    : [];

/** Places where letters are typed or find an entry of a list. */
const TAKES_LETTERS =
  "[contenteditable='true'],[role='textbox'],[role='combobox'],[role='menu'],[role='listbox'],[aria-haspopup='listbox'],[role='grid'],[role='tree']";

/** Whether typing goes into this element, so plain keys belong to it. */
export function isTypingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest(TAKES_LETTERS)) return true;
  if (target instanceof HTMLInputElement)
    return !["checkbox", "radio", "button", "submit", "range", "color", "file"].includes(
      target.type,
    );
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}
