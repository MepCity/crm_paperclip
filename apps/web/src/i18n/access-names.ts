import { english, type MessageKey } from "./catalogs";

const builtIn: Readonly<Record<string, string>> = english.access.builtInNames;

/**
 * A profile, a role, a layout or a pipeline as people read it: those every organization starts with have a name in each
 * language for as long as nobody renames them. Names are unique, so the name says which it is.
 */
export const accessName = (name: string, t: (key: MessageKey) => string): string =>
  Object.hasOwn(builtIn, name) ? t(`access.builtInNames.${name}` as MessageKey) : name;

/** The same for a list to choose from. */
export const accessNames = <Item extends { name: string }>(
  items: readonly Item[],
  t: (key: MessageKey) => string,
): Item[] => items.map((item) => ({ ...item, name: accessName(item.name, t) }));
