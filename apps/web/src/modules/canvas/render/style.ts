import type { CanvasPage, CanvasStyle } from "@crm/core/canvas/model";
import type { CSSProperties } from "react";

const SHADOWS = {
  none: "none",
  small: "0 1px 2px rgb(16 24 40 / 0.12)",
  medium: "0 3px 10px rgb(16 24 40 / 0.14)",
  large: "0 10px 28px rgb(16 24 40 / 0.2)",
} as const;
const CASES = { none: "none", upper: "uppercase", lower: "lowercase" } as const;
const SIDES = {
  all: "border",
  top: "borderTop",
  right: "borderRight",
  bottom: "borderBottom",
  left: "borderLeft",
} as const;
const edges = (values: readonly number[]) => values.map((value) => `${value}px`).join(" ");

/** The only way from a stored style to the page: known keys to known properties. */
export function cssOf(style: CanvasStyle | undefined): CSSProperties | undefined {
  if (!style) return undefined;
  const css: CSSProperties = {};
  if (style.fontSize !== undefined) css.fontSize = style.fontSize;
  if (style.weight !== undefined) css.fontWeight = style.weight;
  if (style.color) css.color = style.color;
  if (style.italic !== undefined) css.fontStyle = style.italic ? "italic" : "normal";
  if (style.underline || style.strike)
    css.textDecorationLine = [style.underline && "underline", style.strike && "line-through"]
      .filter(Boolean)
      .join(" ");
  if (style.letterCase) css.textTransform = CASES[style.letterCase];
  if (style.align) css.textAlign = style.align;
  if (style.lineHeight !== undefined) css.lineHeight = style.lineHeight;
  if (style.background) css.backgroundColor = style.background;
  if (style.gradient) {
    const { from, to, angle } = style.gradient;
    css.backgroundImage = `linear-gradient(${angle}deg, ${from}, ${to})`;
  }
  if (style.border) {
    const { width, line, color, side } = style.border;
    css[SIDES[side]] = `${width}px ${line} ${color}`;
  }
  if (style.radius !== undefined) css.borderRadius = style.radius;
  if (style.shadow) css.boxShadow = SHADOWS[style.shadow];
  if (style.padding) css.padding = edges(style.padding);
  if (style.margin) css.margin = edges(style.margin);
  if (style.width) {
    css.width = `${style.width.value}${style.width.unit}`;
    css.flex = "0 1 auto";
  }
  if (style.minHeight !== undefined) css.minHeight = style.minHeight;
  return css;
}

/** The space between parts under each other; printed pages read it from the variable. */
export const columnGap = (gap: number) => ({ gap, "--canvas-gap": `${gap}px` }) as CSSProperties;

export function pageCss(page: CanvasPage): CSSProperties {
  return {
    ...cssOf(page.style),
    ...columnGap(page.gap),
    ...(page.maxWidth ? { maxWidth: page.maxWidth, marginInline: "auto" } : {}),
  };
}

/** The place around a button keeps its size and margin, the button itself the rest. */
export const placeOf = ({ width, margin }: CanvasStyle = {}): CanvasStyle => ({
  ...(width ? { width } : {}),
  ...(margin ? { margin } : {}),
});
