import { isMadeModule } from "@crm/core/records/made-modules";
import { english, type MessageKey, type MessageValues } from "./catalogs";

export type ModuleName = { singular: string; plural: string };
/** By module API name: the modules the organization renamed, and the ones it made. */
export type ModuleNames = Readonly<Record<string, ModuleName>>;
type Translate = (key: MessageKey, values?: MessageValues) => string;

const RELATED_LISTS = "metadata.relatedLists.";
const builtIn = english.metadata.modules as Record<string, ModuleName>;
/** Meetings are stored as events, and shown under both names. */
const ALIASES: Readonly<Record<string, string>> = { Events: "Meetings", Meetings: "Events" };

/** Keeps the names that differ from the built-in ones, which are translated instead. */
export function renamedModules(
  stored: Iterable<readonly [string, { singularLabel?: string; pluralLabel?: string }]>,
): ModuleNames {
  const names: Record<string, ModuleName> = {};
  for (const [module, { singularLabel, pluralLabel }] of stored) {
    const own = builtIn[module];
    if (!own) {
      if (isMadeModule(module) && singularLabel && pluralLabel)
        names[module] = { singular: singularLabel, plural: pluralLabel };
      continue;
    }
    const singular = singularLabel ?? own.singular;
    const plural = pluralLabel ?? own.plural;
    if (singular === own.singular && plural === own.plural) continue;
    names[module] = { singular, plural };
    const alias = ALIASES[module];
    if (alias) names[alias] = { singular, plural };
  }
  return names;
}

/** Menu entries that only name a module, such as `shell.price-books` and `settings.labels.leads`. */
const menuModules = new Map<string, readonly [string, keyof ModuleName]>();
for (const [group, labels] of [
  ["shell", english.shell],
  ["settings.labels", english.settings.labels],
] as const)
  for (const [key, label] of Object.entries(labels))
    for (const [module, own] of Object.entries(builtIn))
      if (label === own.plural) menuModules.set(`${group}.${key}`, [module, "plural"]);
      else if (label === own.singular) menuModules.set(`${group}.${key}`, [module, "singular"]);

/**
 * Puts the organization's own module names wherever a message only names a module, and its
 * translation of a related list wherever a message only names that list.
 */
export function withModuleNames(
  translate: Translate,
  names: Readonly<Record<string, Partial<ModuleName>>> | null,
  relatedList: (key: string) => string | undefined = () => undefined,
): Translate {
  return (key, values) => {
    if (key.startsWith(RELATED_LISTS))
      return relatedList(key.slice(RELATED_LISTS.length)) ?? translate(key, values);
    if (!names) return translate(key, values);
    const named = /^metadata\.modules\.(\w+)\.(singular|plural)$/.exec(key);
    const [module, form] = named
      ? [named[1], named[2] as keyof ModuleName]
      : (menuModules.get(key) ?? []);
    const own = module && form ? names[module]?.[form] : undefined;
    if (own) return own;
    const transfer = /^records\.transfer\.(import|export)Item\.(\w+)$/.exec(key);
    const moved = transfer?.[2] ? names[transfer[2]] : undefined;
    if (moved?.plural)
      return translate(
        transfer?.[1] === "import" ? "records.transfer.title" : "records.transfer.exportTitle",
        { module: moved.plural },
      );
    return translate(key, values);
  };
}
