import type { HistoryRef, RecordHistoryEvent } from "../history";

type Ref = { module: string; id: string };
/** One stored link. Never edited: every change replaces the whole collection. */
export interface RecordLink {
  holder: Ref;
  item: Ref;
  createdBy: string;
  createdTime: string;
}
export type RecordLinks = Map<string, RecordLink>;

/** The pair is the key, so one pair can never be linked twice. */
export const linkKey = ({ holder, item }: Pick<RecordLink, "holder" | "item">) =>
  `${holder.module}:${holder.id}|${item.module}:${item.id}`;

const is = (ref: Ref, module: string, id: string) => ref.module === module && ref.id === id;

/** The other ends of a record's links into one module, newest link first. */
export function linkedIds(links: RecordLinks, module: string, id: string, related: string) {
  const ids: string[] = [];
  for (const { holder, item } of links.values()) {
    if (is(holder, module, id) && item.module === related) ids.push(item.id);
    else if (is(item, module, id) && holder.module === related) ids.push(holder.id);
  }
  return ids.reverse();
}

/** Merged-away records hand their links to the master; a pair it already has stays single. */
export function mergeLinks(
  links: RecordLinks,
  module: string,
  removed: readonly string[],
  masterId: string,
): RecordLinks {
  const gone = new Set(removed);
  const moved = (ref: Ref) =>
    ref.module === module && gone.has(ref.id) ? { module, id: masterId } : ref;
  const next: RecordLinks = new Map();
  let changed = false;
  for (const [key, link] of links) {
    const holder = moved(link.holder);
    const item = moved(link.item);
    if (holder === link.holder && item === link.item) next.set(key, link);
    else {
      changed = true;
      const replacement = { ...link, holder, item };
      const replacementKey = linkKey(replacement);
      if (!links.has(replacementKey)) next.set(replacementKey, replacement);
    }
  }
  return changed ? next : links;
}

/** A converted lead is closed: what it was linked to follows to every record it became. */
export function convertLinks(
  links: RecordLinks,
  leadId: string,
  targets: readonly { module: string; id: string | null }[],
): RecordLinks {
  const own = [...links].filter(([, link]) => is(link.holder, "Leads", leadId));
  if (!own.length) return links;
  const next: RecordLinks = new Map(links);
  for (const [key, link] of own) {
    next.delete(key);
    for (const { module, id } of targets) {
      if (!id) continue;
      const copy = { ...link, holder: { module, id } };
      if (!next.has(linkKey(copy))) next.set(linkKey(copy), copy);
    }
  }
  return next;
}

/**
 * A deleted record keeps its links, hidden, so that restoring it in any order brings them back.
 * They go when the record does.
 */
export function purgeLinks(links: RecordLinks, purged: readonly Ref[]): RecordLinks {
  const gone = new Set(purged.map(({ module, id }) => `${module}:${id}`));
  const kept = [...links].filter(
    ([, { holder, item }]) =>
      !gone.has(`${holder.module}:${holder.id}`) && !gone.has(`${item.module}:${item.id}`),
  );
  return kept.length === links.size ? links : new Map(kept);
}

/** Undoes one commit's link changes that nobody touched since. */
export function revertLinks(
  current: RecordLinks,
  before: RecordLinks,
  after: RecordLinks,
): RecordLinks {
  if (before === after) return current;
  const next: RecordLinks = new Map(current);
  for (const [key, link] of after) if (!before.has(key) && next.get(key) === link) next.delete(key);
  for (const [key, link] of before) if (!after.has(key) && !next.has(key)) next.set(key, link);
  return next;
}

/** Both records of an added or removed link get an entry about the other one. */
export function linkHistory(
  before: RecordLinks,
  after: RecordLinks,
  commit: Pick<RecordHistoryEvent, "actor" | "occurredAt" | "sequence" | "source">,
  operationId: string,
  firstOrdinal: number,
): RecordHistoryEvent[] {
  if (before === after) return [];
  const events: RecordHistoryEvent[] = [];
  const append = (kind: RecordHistoryEvent["kind"], stream: Ref, subject: Ref) => {
    const ref = ({ module, id }: Ref): HistoryRef => ({ module, recordId: id });
    events.push({
      id: globalThis.crypto.randomUUID(),
      schemaVersion: 1,
      stream: ref(stream),
      subject: ref(subject),
      kind,
      ...commit,
      operationId,
      ordinal: firstOrdinal + events.length,
      mechanism: "link",
      changes: [],
      payload: null,
    });
  };
  const both = (kind: RecordHistoryEvent["kind"], { holder, item }: RecordLink) => {
    append(kind, holder, item);
    append(kind, item, holder);
  };
  for (const [key, link] of after) if (!before.has(key)) both("related_record_added", link);
  for (const [key, link] of before) if (!after.has(key)) both("related_record_removed", link);
  return events;
}
