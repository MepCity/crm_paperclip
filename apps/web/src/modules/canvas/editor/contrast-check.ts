import { DEFAULT_INK, groundOf, weakContrast } from "@crm/core/canvas/contrast";
import type { CanvasStyle, EditorDefinition, EditorPart } from "@crm/core/canvas/model";
import { childrenOf } from "@crm/core/canvas/model";

export type ContrastSpot = "text" | "label" | "value" | "title";
export interface ContrastProblem {
  id: string;
  spot: ContrastSpot;
  ratio: number;
}

/** Sections and tab groups are white cards when the design gives them no fill. */
const CARD: CanvasStyle = { background: "#ffffff" };
const ownGround = (part: EditorPart): CanvasStyle => ({
  ...(["section", "tabs", "tab", "table"].includes(part.type) ? CARD : {}),
  ...part.style,
});

/** Every text that is hard to read on what lies under it. */
export function contrastProblems(
  definition: Pick<EditorDefinition, "nodes" | "root" | "page">,
): ContrastProblem[] {
  const problems: ContrastProblem[] = [];
  const { nodes, page } = definition;
  const visit = (
    ids: readonly string[],
    above: readonly CanvasStyle[],
    ink: string | undefined,
  ) => {
    for (const id of ids) {
      const part = nodes[id];
      if (!part) continue;
      const own = ownGround(part);
      const chain = [own, ...above];
      const here = part.style?.color ?? ink;
      const check = (spot: ContrastSpot, colour: string, style: CanvasStyle = {}) => {
        const ratio = weakContrast(colour, groundOf([style, ...chain], page), {
          fontSize: style.fontSize ?? part.style?.fontSize,
          weight: style.weight ?? part.style?.weight,
        });
        if (ratio !== null) problems.push({ id, spot, ratio });
      };
      if (part.type === "text" || (part.type === "block" && part.block === "title"))
        check("text", here ?? DEFAULT_INK.text);
      if (part.type === "field") {
        if (part.label !== "none")
          check("label", part.labelStyle?.color ?? DEFAULT_INK.label, part.labelStyle);
        check("value", part.valueStyle?.color ?? here ?? DEFAULT_INK.text, part.valueStyle);
      }
      if ((part.type === "section" || part.type === "column") && part.title)
        check("title", part.titleStyle?.color ?? here ?? DEFAULT_INK.text, part.titleStyle);
      if (part.type === "button" && (part.style?.color || part.style?.background))
        check(
          "text",
          part.style.color ?? (part.look === "primary" ? "#ffffff" : DEFAULT_INK.text),
          part.style.background
            ? part.style
            : { background: part.look === "primary" ? DEFAULT_INK.link : "#ffffff" },
        );
      visit(childrenOf(part), chain, here);
    }
  };
  visit(definition.root, [], page.style?.color);
  return problems;
}
