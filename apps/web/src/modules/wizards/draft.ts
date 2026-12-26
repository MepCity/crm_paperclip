import {
  newButton,
  newId,
  newScreen,
  newSection,
  nextScreen,
  screenFields,
  WIZARD_LIMITS,
  type WizardButton,
  type WizardDefinition,
  type WizardItem,
  type WizardScreen,
  wizardPath,
} from "@crm/core/wizards/model";

/** Box of a screen on the canvas. */
export const NODE = { width: 220, height: 92 } as const;
export const GRID = 20;
const MAX = 20_000;
export const snap = (value: number) => Math.min(MAX, Math.max(0, Math.round(value / GRID) * GRID));

export const canvasSize = ({ screens }: WizardDefinition) => ({
  width: Math.max(1100, ...screens.map(({ x }) => x + NODE.width + 200)),
  height: Math.max(600, ...screens.map(({ y }) => y + NODE.height + 160)),
});

export const screenAt = ({ screens }: WizardDefinition, point: { x: number; y: number }) =>
  screens.find(
    ({ x, y }) =>
      point.x >= x && point.x <= x + NODE.width && point.y >= y && point.y <= y + NODE.height,
  );

export const withScreen = (
  definition: WizardDefinition,
  screen: WizardScreen,
): WizardDefinition => ({
  ...definition,
  screens: definition.screens.map((other) => (other.id === screen.id ? screen : other)),
});

/** A free place to the right of everything. */
export const freePlace = ({ screens }: WizardDefinition) => {
  const last = screens.reduce<WizardScreen | null>(
    (right, screen) => (!right || screen.x > right.x ? screen : right),
    null,
  );
  return last ? { x: snap(last.x + NODE.width + 80), y: last.y } : { x: 60, y: 80 };
};

/** Adds a screen; the first one starts the wizard and asks what no record can do without. */
export function addScreen(
  definition: WizardDefinition,
  at: { x: number; y: number },
  texts: { screen: string; section: string },
  mandatory: readonly string[],
): { definition: WizardDefinition; id: string } {
  const first = definition.screens.length === 0;
  const placed = new Set(definition.screens.flatMap(screenFields));
  const screen = newScreen(texts.screen, { x: snap(at.x), y: snap(at.y) }, [
    newSection(texts.section, first ? mandatory.filter((name) => !placed.has(name)) : []),
  ]);
  return {
    id: screen.id,
    definition: {
      home: first ? screen.id : definition.home,
      screens: [...definition.screens, screen],
    },
  };
}

/** Its links go with a screen; what else a linking button had is worth nothing without them. */
export function removeScreen(definition: WizardDefinition, id: string): WizardDefinition {
  const screens = definition.screens
    .filter((screen) => screen.id !== id)
    .map((screen) => ({ ...screen, buttons: screen.buttons.filter(({ link }) => link !== id) }));
  return {
    home: definition.home === id ? (screens[0]?.id ?? "") : definition.home,
    screens,
  };
}

/** Leads from one screen to another with its linking button; null takes the button away. */
export function connect(
  definition: WizardDefinition,
  from: string,
  to: string | null,
  name: string,
): WizardDefinition {
  const screen = definition.screens.find(({ id }) => id === from);
  if (!screen || from === to) return definition;
  const linking = screen.buttons.find(({ link }) => link !== null);
  const buttons = !to
    ? screen.buttons.filter(({ link }) => link === null)
    : linking
      ? screen.buttons.map((button) => (button === linking ? { ...button, link: to } : button))
      : [...screen.buttons, newButton(name, { link: to })];
  return withScreen(definition, { ...screen, buttons });
}

export const linkOf = (definition: WizardDefinition, screen: WizardScreen) =>
  nextScreen(definition, screen)?.id ?? null;

/** Fields a condition of this screen can ask about: its own and those of earlier screens. */
export function knownFields(
  definition: WizardDefinition,
  screen: WizardScreen,
  companions: Readonly<Record<string, readonly string[]>>,
): Set<string> {
  const path = wizardPath(definition);
  const index = path.findIndex(({ id }) => id === screen.id);
  const screens = index < 0 ? [screen] : [...path.slice(0, index), screen];
  return new Set(
    screens.flatMap(screenFields).flatMap((name) => [name, ...(companions[name] ?? [])]),
  );
}

/** Where an item stands: the section's index and the place inside. */
interface Place {
  section: number;
  index: number;
}
export function placeOf({ sections }: WizardScreen, id: string): Place | undefined {
  for (const [section, { items }] of sections.entries()) {
    const index = items.findIndex((item) => item.id === id);
    if (index >= 0) return { section, index };
  }
  return undefined;
}

export function insertItem(screen: WizardScreen, item: WizardItem, to: Place): WizardScreen {
  return {
    ...screen,
    sections: screen.sections.map((section, index) =>
      index === to.section
        ? { ...section, items: section.items.toSpliced(to.index, 0, item) }
        : section,
    ),
  };
}

/** Rules forget what left the screen; one that does nothing any more is dropped. */
export function pruned(screen: WizardScreen): WizardScreen {
  const fields = new Set(screenFields(screen));
  const ids = new Set(screen.sections.flatMap(({ id, items }) => [id, ...items.map((i) => i.id)]));
  return {
    ...screen,
    rules: screen.rules.map((rule) => ({
      ...rule,
      showFields: rule.showFields.filter((name) => fields.has(name)),
      requireFields: rule.requireFields.filter((name) => fields.has(name)),
      lockFields: rule.lockFields.filter((name) => fields.has(name)),
      setValues: rule.setValues.filter(({ field }) => !field || fields.has(field)),
      showSections: rule.showSections.filter((id) => ids.has(id)),
      showTexts: rule.showTexts.filter((id) => ids.has(id)),
      ...(rule.showWidgets && { showWidgets: rule.showWidgets.filter((id) => ids.has(id)) }),
    })),
  };
}

export const removeItem = (screen: WizardScreen, id: string): WizardScreen =>
  pruned({
    ...screen,
    sections: screen.sections.map((section) => ({
      ...section,
      items: section.items.filter((item) => item.id !== id),
    })),
  });

/** Moves an item in front of the place it is dropped on. */
export function moveItem(screen: WizardScreen, id: string, to: Place): WizardScreen {
  const from = placeOf(screen, id);
  const item = from && screen.sections[from.section]?.items[from.index];
  if (!from || !item) return screen;
  const index = from.section === to.section && from.index < to.index ? to.index - 1 : to.index;
  const without = {
    ...screen,
    sections: screen.sections.map((section) => ({
      ...section,
      items: section.items.filter((other) => other.id !== id),
    })),
  };
  return insertItem(without, item, { section: to.section, index });
}

/** One step up or down, over the border of its section too; undefined at the end. */
export function stepOf(screen: WizardScreen, id: string, step: -1 | 1): Place | undefined {
  const from = placeOf(screen, id);
  if (!from) return undefined;
  const length = screen.sections[from.section]?.items.length ?? 0;
  if (step === -1) {
    if (from.index > 0) return { section: from.section, index: from.index - 1 };
    const before = screen.sections[from.section - 1];
    return before && { section: from.section - 1, index: before.items.length };
  }
  if (from.index < length - 1) return { section: from.section, index: from.index + 2 };
  return screen.sections[from.section + 1] && { section: from.section + 1, index: 0 };
}

export const textCount = ({ sections }: WizardScreen) =>
  sections.flatMap(({ items }) => items).filter(({ kind }) => kind === "text").length;
export const canAddText = (screen: WizardScreen) => textCount(screen) < WIZARD_LIMITS.texts;
export const fieldItem = (field: string): WizardItem => ({ kind: "field", id: newId(), field });
export const textItem = (text: string): WizardItem => ({ kind: "text", id: newId(), text });

export const withButton = (screen: WizardScreen, button: WizardButton): WizardScreen => ({
  ...screen,
  buttons: screen.buttons.map((other) => (other.id === button.id ? button : other)),
});

/** Black or white, whichever can be read on the colour. */
export function inkOn(color: string): string {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#1b2333" : "#ffffff";
}
export const buttonStyle = ({ style }: Pick<WizardButton, "style">) => ({
  background: style.color,
  color: inkOn(style.color),
  borderRadius: { normal: 0, curved: 6, round: 999 }[style.shape],
  border: inkOn(style.color) === "#ffffff" ? "1px solid transparent" : "1px solid #c5ccd9",
});
