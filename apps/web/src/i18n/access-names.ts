import { english, type MessageKey } from "./catalogs";

const builtIn: Readonly<Record<string, string>> = english.access.builtInNames;

/**
 * A profile, a role, a layout or a pipeline as people read it: those every organization starts with have a name in each
 * language for as long as nobody renames them. Names are unique, so the name says which it is.
 */
export const accessName = (name: string, t: (key: MessageKey) => string): string =>
  Object.hasOwn(builtIn, name) ? t(`access.builtInNames.${name}` as MessageKey) : name;

/** Who did something: a change no member made is the system's. */
export const actorName = (
  { id, name }: { id?: string | null; name: string },
  t: (key: MessageKey) => string,
): string => (id === "system" && name === "System" ? t("approvals.system") : name);

/** `accessName` for a list to choose from. */
export const accessNames = <Item extends { name: string }>(
  items: readonly Item[],
  t: (key: MessageKey) => string,
): Item[] => items.map((item) => ({ ...item, name: accessName(item.name, t) }));
