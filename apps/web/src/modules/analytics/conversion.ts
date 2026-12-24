import type { DashboardComponent, DashboardConversionStage } from "@crm/core/dashboards";
import type { Criteria, FieldValue, RecordData } from "@crm/core/records";
import type { ReportGroupNode, ReportResult } from "@/modules/reports/port";
import type { ReportSource } from "@/modules/reports/record-port";
import type { ConversionRow } from "./port";
import { withDerived } from "./sources";

/** Reads the records of a module that meet the conditions, with the given lookups. */
export type ReadLinks = (
  module: string,
  criteria: Criteria | null,
  fields: readonly string[],
) => Promise<ReportResult>;

const linkedTo = (value: FieldValue | undefined, module: string): string | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { id, module: target } = value as { id?: unknown; module?: unknown };
  return typeof id === "string" && target === module ? id : null;
};

/**
 * The records of the component's module that reached each stage; the first stage is all of them.
 * A stage only counts those that reached the one before it. Every module is read as the person who
 * looks, so a contact or deal they may not see leads nowhere.
 */
export async function reachedStages(
  { module, criteria }: Pick<DashboardComponent, "module" | "criteria">,
  stages: readonly DashboardConversionStage[],
  read: ReadLinks,
): Promise<ReadonlySet<string>[]> {
  const linksOf = (stage: DashboardConversionStage) =>
    stage.path[0]?.direction === "to" ? [stage.path[0].field] : [];
  const own = [...new Set(stages.flatMap(linksOf))];
  const base = await read(module, criteria, own);
  const reached: ReadonlySet<string>[] = [new Set(base.rows.map(({ id }) => id))];
  for (const { path, criteria: conditions } of stages) {
    const before = reached.at(-1) as ReadonlySet<string>;
    /** Records of the module reached so far, each with the first records it was reached from. */
    let from = new Map([...before].map((id) => [id, new Set([id])]));
    let rows = base.rows.map(({ id, values }) => ({
      id,
      fields: Object.fromEntries(own.map((name, index) => [name, values[index]])),
    }));
    let current = module;
    for (const [index, link] of path.entries()) {
      const next = path[index + 1];
      const fields = [
        ...(link.direction === "from" ? [link.field] : []),
        ...(next?.direction === "to" ? [next.field] : []),
      ];
      const found = await read(link.module, next ? null : conditions, [...new Set(fields)]);
      const names = [...new Set(fields)];
      const there = found.rows.map(({ id, values }) => ({
        id,
        fields: Object.fromEntries(names.map((name, at) => [name, values[at]])),
      }));
      const arrived = new Map<string, Set<string>>();
      const arrive = (id: string, origins: ReadonlySet<string> | undefined) => {
        if (!origins) return;
        const list = arrived.get(id) ?? new Set<string>();
        for (const origin of origins) list.add(origin);
        arrived.set(id, list);
      };
      if (link.direction === "to") {
        const known = new Set(there.map(({ id }) => id));
        for (const row of rows) {
          const id = linkedTo(row.fields[link.field], link.module);
          if (id !== null && known.has(id)) arrive(id, from.get(row.id));
        }
      } else
        for (const row of there) {
          const id = linkedTo(row.fields[link.field], current);
          if (id !== null) arrive(row.id, from.get(id));
        }
      from = arrived;
      rows = there;
      current = link.module;
    }
    reached.push(new Set([...from.values()].flatMap((origins) => [...origins])));
  }
  return reached;
}

/** The same records without those that did not reach the stage. */
export const onlyReached = (
  source: ReportSource,
  module: string,
  ids: ReadonlySet<string>,
): ReportSource =>
  withDerived(source, module, [], (record: RecordData) => (ids.has(record.id) ? [record] : []));

/** One line per value of the classification, in the order the first stage has them. */
export function conversionRows(
  first: readonly Pick<ReportGroupNode, "key" | "value">[],
  stages: readonly (readonly ReportGroupNode[])[],
): ConversionRow[] {
  const counts = stages.map((nodes) => new Map(nodes.map(({ key, count }) => [key, count])));
  return first.map(({ key, value }) => ({
    key,
    value,
    counts: counts.map((stage) => stage.get(key) ?? 0),
  }));
}
