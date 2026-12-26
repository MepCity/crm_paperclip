import { isMadeModule } from "../records/made-modules";
import { PIPELINE_FIELD_ID, STAGE_FIELD_ID } from "../records/pipelines";
import {
  canonical,
  changedParts,
  fingerprint,
  type Item,
  type Items,
  knownSecrets,
  mentions,
  namesOf,
  pageOf,
  withholdsValue,
} from "./items";
import { type ItemPage, type ItemRight, kindInfo } from "./kinds";
import { hasMark, type JsonObject, unmarked } from "./marks";

export type ChangeAction = "added" | "changed" | "removed";
/** Why a change cannot be deployed as it is. `items` are names, never values. */
export interface Obstacle {
  reason: "files" | "record" | "removedModule" | "inUse" | "missing";
  items: readonly string[];
}
export interface Change {
  id: string;
  kind: string;
  module: string | null;
  name: string;
  action: ChangeAction;
  page: ItemPage;
  right: ItemRight;
  /** Names of the properties that differ. */
  parts: readonly string[];
  /** Production changed the same item since the copy was made. */
  conflict: boolean;
  /** Other changes that have to go along. */
  needs: readonly string[];
  obstacles: readonly Obstacle[];
  /** It holds a secret production does not have, so it arrives switched off. */
  incomplete: boolean;
}

/** Ids of records made in a sandbox come from a range of their own; see `SANDBOX_ID_OFFSET`. */
export const SANDBOX_ID_OFFSET = 500_000_000_000n;
const MODULE_IDS = 1_000_000_000_000n;
export const isSandboxRecordId = (id: string): boolean =>
  /^\d{18}$/.test(id) && BigInt(id) % MODULE_IDS >= SANDBOX_ID_OFFSET;
/** Marks of secrets, tokens and checksums: by chance one holds as many digits as a record id. */
const HEX = /[0-9a-f]{32,}/gi;
const namesSandboxRecord = (item: Item): boolean =>
  (
    JSON.stringify(item.value)
      .replace(HEX, "")
      .match(/(?<![0-9])\d{18}(?![0-9])/g) ?? []
  ).some(isSandboxRecordId);

export interface Comparison {
  /** Fingerprints of the items when the copy was made. */
  baseline: ReadonlyMap<string, string>;
  sandbox: Items;
  production: Items;
  salt: string;
  /** Pages whose items the sandbox was made with; null for all. */
  pages: ReadonlySet<ItemPage> | null;
}

type Names = readonly (readonly string[])[];
const minus = (names: Names, others: Names): Names => {
  const known = new Set(others.map((words) => canonical([...words])));
  return names.filter((words) => !known.has(canonical([...words])));
};
const none: Names = [];
const isPipelinePart = ({ kind, key }: Item) =>
  kind === "pipelines" ||
  (kind === "field" && [PIPELINE_FIELD_ID, STAGE_FIELD_ID].some((id) => key.endsWith(`:${id}`)));

export function compare({ baseline, sandbox, production, salt, pages }: Comparison): Change[] {
  const rows = [...new Set([...baseline.keys(), ...sandbox.keys(), ...production.keys()])].flatMap(
    (id) => {
      const [copy, real] = [sandbox.get(id), production.get(id)];
      const item = copy ?? real;
      if (!item || copy?.personal || real?.personal || (pages && !pages.has(pageOf(item))))
        return [];
      const now = copy && fingerprint(copy, salt);
      if (now === baseline.get(id)) return [];
      const there = real && fingerprint(real, salt);
      if (now === there) return [];
      // What belonged to a module the sandbox deleted is told by the module itself.
      const { module, kind } = item;
      if (!copy && kind !== "module" && module && isMadeModule(module))
        if (!sandbox.has(`module/${module}`)) return [];
      return [{ id, item, copy, real, conflict: there !== baseline.get(id) }];
    },
  );
  const changed = new Map(rows.map((row) => [row.id, row]));
  const formLinks = new Map<string, Set<string>>();
  const linkChanges = (from: string, to: string) => {
    const links = formLinks.get(from) ?? new Set<string>();
    links.add(to);
    formLinks.set(from, links);
  };
  for (const { id, real, copy, item } of rows) {
    if (item.kind !== "canvas_design") continue;
    const before = (real?.value.row as JsonObject | undefined)?.template_id;
    const after = (copy?.value.row as JsonObject | undefined)?.template_id;
    if (before === after) continue;
    for (const parent of [before, after]) {
      const template = `canvas_design/${parent}`;
      if (typeof parent !== "string" || !changed.has(template)) continue;
      linkChanges(id, template);
      linkChanges(template, id);
    }
  }
  const added = new Map<string, Names>();
  const gone = new Map<string, Names>();
  for (const { id, copy, real } of rows) {
    const [next, before] = [copy ? namesOf(copy) : none, real ? namesOf(real) : none];
    added.set(id, minus(next, before));
    gone.set(id, minus(before, next));
  }

  // A value that leaves its global set stays in use where a field goes on with it by itself.
  const offered = [...sandbox.values()].filter((item) =>
    ["global_set", "field"].includes(item.kind),
  );

  // What production deleted while the sandbox still has it as it was copied is no row of its own.
  const arriving = [...added.values()].flat();
  const lost = [...sandbox].flatMap(([id, item]) => {
    if (changed.has(id)) return [];
    const real = production.get(id);
    const words = minus(minus(namesOf(item), real ? namesOf(real) : none), arriving);
    return words.map((one) => ({ item, words: one }));
  });

  return rows.map(({ id, item, copy, real, conflict }): Change => {
    const needs = new Set(formLinks.get(id));
    const obstacles: Obstacle[] = [];
    if (copy)
      for (const other of rows)
        if (other.id !== id && added.get(other.id)?.some((words) => mentions(copy, words)))
          needs.add(other.id);
    // Without its own level a new module would be open to nobody or to everybody.
    if (item.kind === "module" && !real && changed.has(`module_default/${item.key}`))
      needs.add(`module_default/${item.key}`);
    // A pipeline and the options of its fields are one definition.
    for (const other of rows)
      if (other.id !== id && other.item.module === item.module)
        if (isPipelinePart(item) && isPipelinePart(other.item)) needs.add(other.id);
    const left = gone.get(id) ?? none;
    const removed =
      item.kind === "global_set" && left.length ? minus(left, offered.flatMap(namesOf)) : left;
    if (item.kind === "module" && real && !copy)
      obstacles.push({ reason: "removedModule", items: [] });
    else if (removed.length) {
      const users: string[] = [];
      for (const [otherId, other] of production) {
        // A deleted field leaves the card by itself.
        if (otherId === id || other.kind === "business_card") continue;
        if (!removed.some((words) => mentions(other, words))) continue;
        const later = changed.get(otherId);
        if (later && !(later.copy && removed.some((words) => mentions(later.copy as Item, words))))
          needs.add(otherId);
        else users.push(other.personal ? "" : other.name);
      }
      if (users.length) obstacles.push({ reason: "inUse", items: [...new Set(users)] });
    }
    // A save in the sandbox takes the images out of a document, as they were not copied.
    const images = item.kind === "inventory_template" && real?.refused === "files";
    if (copy?.refused === "files" || images) obstacles.push({ reason: "files", items: [] });
    const missing = lost.filter(
      ({ words }) => copy && mentions(copy, words) && !(real && mentions(real, words)),
    );
    if (missing.length)
      obstacles.push({
        reason: "missing",
        items: [...new Set(missing.map(({ item: one }) => (one.personal ? "" : one.name)))],
      });
    if (copy && namesSandboxRecord(copy)) obstacles.push({ reason: "record", items: [] });
    return {
      id,
      kind: item.kind,
      module: item.module,
      name: item.name,
      action: !copy ? "removed" : real ? "changed" : "added",
      ...kindInfo(item.kind, (item.value.row as JsonObject | undefined)?.kind),
      parts: changedParts(real, copy, salt),
      conflict,
      needs: [...needs],
      obstacles,
      incomplete: copy
        ? hasMark(unmarked(copy.value, knownSecrets(real, salt))) ||
          (!real && withholdsValue(copy.kind, (copy.value.row ?? {}) as JsonObject))
        : false,
    };
  });
}

/** The chosen changes and everything they need, in no particular order. */
export function withNeeds(changes: readonly Change[], chosen: Iterable<string>): Set<string> {
  const known = new Map(changes.map((change) => [change.id, change]));
  const all = new Set<string>();
  const add = (id: string) => {
    const change = known.get(id);
    if (!change || all.has(id)) return;
    all.add(id);
    change.needs.forEach(add);
  };
  for (const id of chosen) add(id);
  return all;
}
