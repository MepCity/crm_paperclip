import { hasWordStart, searchKey, searchTerms } from "@crm/core/text";
import type { Icon } from "@/components/ui/icon";

/**
 * The window starts the organization's own commands. `everything` also puts pages, records,
 * settings, new records and what was used last into it, as the first version did.
 */
export const OFFERED = { everything: false };

export const GROUPS = ["recent", "script", "do", "go", "create", "settings", "record"] as const;
export type CommandGroup = (typeof GROUPS)[number];

export interface CommandEntry {
  /** Stable, because the recent commands are kept by it. */
  id: string;
  group: CommandGroup;
  label: string;
  /** Said after the label: the module of a record, what a command does. */
  hint?: string;
  icon?: Icon;
  /** Other ways to ask for it: the names in the other language, older names. */
  words: readonly string[];
  /** The keys the person gave it. */
  keys?: string | null;
  run: () => void;
}

/** Of the entries of one group, how many show while something is typed. */
export const PER_GROUP = 8;

/** Lower is better; null when the entry is not meant. */
function score(entry: CommandEntry, wanted: string, terms: readonly string[]): number | null {
  const label = searchKey(entry.label);
  if (label === wanted) return 0;
  if (label.startsWith(wanted)) return 1;
  const names = entry.words.map(searchKey);
  if (names.some((name) => name.startsWith(wanted))) return 2;
  for (const [index, name] of [label, ...names].entries())
    if (terms.every((term) => hasWordStart(name, term))) return index ? 4 : 3;
  // The words of both languages and the group together: "yeni lead", "ayarlar users".
  const all = [label, ...names].join(" ");
  return terms.every((term) => all.includes(term)) ? 5 : null;
}

/** What the typed words mean, best first; the group with the best entry comes first. */
export function findCommands(
  entries: readonly CommandEntry[],
  query: string,
): { group: CommandGroup; entries: CommandEntry[] }[] {
  const terms = searchTerms(query);
  const wanted = searchKey(query.trim()).replace(/\s+/g, " ");
  if (!terms.length)
    return GROUPS.flatMap((group) => {
      const own = entries.filter((entry) => entry.group === group);
      return own.length ? [{ group, entries: own }] : [];
    });
  const found = entries.flatMap((entry) => {
    const points = score(entry, wanted, terms);
    return points === null ? [] : [{ entry, points }];
  });
  return GROUPS.flatMap((group) => {
    const own = found
      .filter(({ entry }) => entry.group === group)
      .sort((a, b) => a.points - b.points);
    return own.length
      ? [
          {
            group,
            best: own[0]?.points ?? 0,
            entries: own.slice(0, PER_GROUP).map(({ entry }) => entry),
          },
        ]
      : [];
  })
    .sort((a, b) => a.best - b.best)
    .map(({ group, entries: own }) => ({ group, entries: own }));
}
