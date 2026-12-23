import { addUp, type ForecastModel } from "@crm/core/forecasts/model";
import { type ForecastNode, forecastNodes, isMismatch } from "@crm/core/forecasts/tree";
import type { DecimalValue } from "@/components/ui/decimal-field";

/** Targets typed but not saved, by row; text stands for something that is not a number. */
export type TargetDrafts = Readonly<Record<string, DecimalValue>>;

/** The hierarchy as it would stand with the typed targets. */
export function withDrafts(
  node: ForecastNode,
  drafts: TargetDrafts,
  model: ForecastModel,
): ForecastNode {
  const children = node.children.map((child) => withDrafts(child, drafts, model));
  const below = children.flatMap((child) => child.target.amount ?? []);
  const split = below.length ? addUp(below) : null;
  const draft = drafts[node.id];
  const sums = node.kind === "scope" || (model === "bottom_up" && node.kind !== "user");
  const amount = sums
    ? split
    : draft === undefined
      ? node.target.amount
      : typeof draft === "number"
        ? draft
        : null;
  return {
    ...node,
    children,
    split: children.length ? split : node.split,
    target: { ...node.target, amount },
  };
}

/** Whether any target differs from the sum of the targets right below it. */
export const hasMismatch = (root: ForecastNode): boolean =>
  [...forecastNodes(root)].some(isMismatch);

/** The typed targets that differ from the saved ones; null while one is not a number. */
export function changedTargets(
  root: ForecastNode,
  drafts: TargetDrafts,
): Record<string, number | null> | null {
  const changed: Record<string, number | null> = {};
  for (const node of forecastNodes(root)) {
    const draft = drafts[node.id];
    if (draft === undefined) continue;
    if (typeof draft === "string") return null;
    if (draft !== node.target.amount) changed[node.id] = draft;
  }
  return changed;
}

/** Gives every row of the same kind beside `id` the same target. */
export function peerDrafts(root: ForecastNode, id: string, value: DecimalValue): TargetDrafts {
  for (const parent of forecastNodes(root)) {
    const node = parent.children.find((child) => child.id === id);
    if (node)
      return Object.fromEntries(
        parent.children
          .filter((child) => child.kind === node.kind && child.editable)
          .map((child) => [child.id, value]),
      );
  }
  return {};
}
