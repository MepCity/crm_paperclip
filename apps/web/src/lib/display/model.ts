/**
 * How a person wants the pages to look and behave (ADR 0061). Only what differs from the standard
 * is stored; a value this version does not know counts as the standard.
 */

const CHOICES = {
  mode: ["day", "night", "auto"],
  menu: ["dark", "lite"],
  color: [
    "blue",
    "ocean",
    "teal",
    "green",
    "olive",
    "gold",
    "orange",
    "red",
    "rose",
    "pink",
    "purple",
    "violet",
    "graphite",
  ],
  contrast: ["standard", "high"],
  font: ["figtree", "system"],
  textSize: ["default", "small", "large", "largest"],
  spacing: ["normal", "condensed", "expanded", "widen"],
  motion: ["default", "minimum", "system"],
  mandatoryMark: ["line", "asterisk", "label"],
  errorColor: [
    "standard",
    "red",
    "orange",
    "purple",
    "blue",
    "black",
    "darkRed",
    "brown",
    "gold",
    "olive",
    "green",
    "darkGreen",
    "teal",
    "cyan",
    "navy",
    "indigo",
    "violet",
    "magenta",
    "pink",
    "rose",
    "gray",
    "slate",
  ],
  focusSize: ["medium", "small", "large", "custom"],
} as const;

const SWITCHES = [
  "magnify",
  "switchLabels",
  "strikeDisabled",
  "formModes",
  "errorIcon",
  "flash",
  "landmarks",
  "shortcuts",
  "readingFocus",
  "underlineLinks",
  "standardOrder",
] as const;

/**
 * Stronger letters and lines. No page offers it now; who chose it before keeps it until the
 * settings are returned to the standard. `true` puts the choice back on the accessibility page.
 */
export const OFFERS_CONTRAST: boolean = false;

/** Whole numbers with their least and greatest value and the standard. */
const NUMBERS = {
  focusHeight: [40, 600, 160],
  focusWidth: [100, 2400, 900],
  focusMask: [20, 90, 60],
} as const;

export const LANDMARKS = [
  "banner",
  "navigation",
  "main",
  "complementary",
  "search",
  "form",
  "contentinfo",
] as const;
export type Landmark = (typeof LANDMARKS)[number];
export const LANDMARK_COLORS = [
  "blue",
  "green",
  "orange",
  "purple",
  "red",
  "teal",
  "gray",
] as const;
export type LandmarkColor = (typeof LANDMARK_COLORS)[number];

type Choices = { -readonly [K in keyof typeof CHOICES]: (typeof CHOICES)[K][number] };
export type ChoiceKey = keyof Choices;
export type SwitchKey = (typeof SWITCHES)[number];
export type NumberKey = keyof typeof NUMBERS;

export type DisplaySettings = Choices &
  Record<SwitchKey, boolean> &
  Record<NumberKey, number> & {
    landmarkColors: Partial<Record<Landmark, LandmarkColor>>;
    /** Keys of an action, such as `z /`; an empty text takes the keys away. */
    shortcutKeys: Record<string, string>;
  };
export type DisplayPatch = { [K in keyof DisplaySettings]?: DisplaySettings[K] | null };

export const choicesOf = <K extends ChoiceKey>(key: K) => CHOICES[key];
export const rangeOf = (key: NumberKey) => {
  const [min, max] = NUMBERS[key];
  return { min, max };
};

export const STANDARD: DisplaySettings = {
  ...(Object.fromEntries(
    Object.entries(CHOICES).map(([key, values]) => [key, values[0]]),
  ) as Choices),
  ...(Object.fromEntries(SWITCHES.map((key) => [key, false])) as Record<SwitchKey, boolean>),
  ...(Object.fromEntries(
    Object.entries(NUMBERS).map(([key, [, , standard]]) => [key, standard]),
  ) as Record<NumberKey, number>),
  landmarkColors: {},
  shortcutKeys: {},
};

/** What the accessibility page returns to the standard; the look of the profile panel stays. */
export const LOOK_KEYS = ["mode", "menu", "color"] as const;
export const ACCESSIBILITY_KEYS = (Object.keys(STANDARD) as (keyof DisplaySettings)[]).filter(
  (key) => !(LOOK_KEYS as readonly string[]).includes(key),
);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const MOST_SHORTCUTS = 60;
/** One to three keys, each with the modifiers it is pressed with. */
const KEYS = /^(?:(?:(?:ctrl|alt|shift|meta)\+){0,4}[^\s+\p{Cc}]{1,12}(?: (?=\S)|$)){1,3}$/u;
const ACTION = /^[a-z][A-Za-z]{1,30}$|^tab:[A-Za-z0-9_]{1,60}$/;

function isValid(key: string, value: unknown): boolean {
  if (key in CHOICES) return (CHOICES[key as ChoiceKey] as readonly unknown[]).includes(value);
  if ((SWITCHES as readonly string[]).includes(key)) return typeof value === "boolean";
  if (key in NUMBERS) {
    const { min, max } = rangeOf(key as NumberKey);
    return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
  }
  if (!isObject(value)) return false;
  const entries = Object.entries(value);
  if (key === "landmarkColors")
    return entries.every(
      ([name, color]) =>
        (LANDMARKS as readonly string[]).includes(name) &&
        (LANDMARK_COLORS as readonly unknown[]).includes(color),
    );
  return (
    entries.length <= MOST_SHORTCUTS &&
    entries.every(
      ([action, keys]) =>
        ACTION.test(action) && typeof keys === "string" && (keys === "" || KEYS.test(keys)),
    )
  );
}

/** The settings of a stored value. */
export function readDisplaySettings(stored: unknown): DisplaySettings {
  const known = isObject(stored)
    ? Object.entries(stored).filter(
        ([key, value]) => Object.hasOwn(STANDARD, key) && isValid(key, value),
      )
    : [];
  return { ...STANDARD, ...Object.fromEntries(known) };
}

/** A change sent by a page, or null when any part of it is not a setting. */
export function parseDisplayPatch(body: unknown): DisplayPatch | null {
  if (!isObject(body)) return null;
  const entries = Object.entries(body);
  if (!entries.length) return null;
  const good = entries.every(
    ([key, value]) => Object.hasOwn(STANDARD, key) && (value === null || isValid(key, value)),
  );
  return good ? (body as DisplayPatch) : null;
}

/** Applies a change; null brings the standard back. */
export function withPatch(settings: DisplaySettings, patch: DisplayPatch): DisplaySettings {
  return {
    ...settings,
    ...Object.fromEntries(
      Object.entries(patch).map(([key, value]) => [
        key,
        value === null || value === undefined ? STANDARD[key as keyof DisplaySettings] : value,
      ]),
    ),
  };
}

const ATTRIBUTES = {
  mode: "data-mode",
  menu: "data-menu",
  color: "data-theme-color",
  contrast: "data-contrast",
  font: "data-font",
  textSize: "data-text-size",
  spacing: "data-spacing",
  motion: "data-motion",
  mandatoryMark: "data-mandatory-mark",
  errorColor: "data-error-color",
  errorIcon: "data-error-icon",
  switchLabels: "data-switch-labels",
  strikeDisabled: "data-strike-disabled",
  underlineLinks: "data-underline-links",
} as const satisfies Partial<Record<keyof DisplaySettings, string>>;

export const DISPLAY_ATTRIBUTES: readonly string[] = Object.values(ATTRIBUTES);

/** Attributes of the page root, which `themes.css` reads; none for the standard. */
export function displayAttributes(settings: DisplaySettings | null): Record<string, string> {
  if (!settings) return {};
  return Object.fromEntries(
    Object.entries(ATTRIBUTES).flatMap(([key, name]) => {
      const value = settings[key as keyof typeof ATTRIBUTES];
      return value === STANDARD[key as keyof typeof ATTRIBUTES]
        ? []
        : [[name, value === true ? "" : String(value)]];
    }),
  );
}

/**
 * Whether personal settings apply to an address. Pages for people outside keep their own look
 * even while somebody of the organization is signed in: sign-in, invitation, portal, web forms.
 */
export const isPersonalPage = (path: string): boolean =>
  /^\/(crm|account|orgs|screen|settings)(\/|\?|$)/.test(path);
