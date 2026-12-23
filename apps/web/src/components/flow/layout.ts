/** A line that leaves a box; `to` names the boxes it leads to. */
export interface FlowOutlet {
  id: string;
  label: string;
  to: readonly string[];
  dashed?: boolean;
}
export interface FlowNode {
  id: string;
  x: number;
  y: number;
  outlets: readonly FlowOutlet[];
}
type Box = Pick<FlowNode, "x" | "y"> & { outlets: { length: number } };

/** Size of a drawn box: a head, then one row for every line that leaves it. */
export const NODE = { width: 220, head: 44, row: 26 } as const;
export const nodeHeight = ({ outlets }: Pick<Box, "outlets">) =>
  NODE.head + outlets.length * NODE.row;

export const flowSize = (nodes: readonly Box[]) => ({
  width: Math.max(900, ...nodes.map(({ x }) => x + NODE.width + 160)),
  height: Math.max(600, ...nodes.map((node) => node.y + nodeHeight(node) + 120)),
});

/** The first place to the right of `from`, or below the others, where nothing is drawn yet. */
export function freePlace(nodes: readonly Box[], from?: Pick<FlowNode, "x" | "y">) {
  const { x, y: top } = from ? { x: from.x + NODE.width + 80, y: from.y } : { x: 40, y: 40 };
  let y = top;
  const covered = () =>
    nodes.some(
      (node) =>
        Math.abs(node.x - x) < NODE.width + 20 &&
        y < node.y + nodeHeight(node) + 20 &&
        node.y < y + NODE.head + 3 * NODE.row,
    );
  while (covered()) y += 40;
  return { x, y };
}
