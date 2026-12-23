import type { CanvasPage, CanvasStyle } from "./model";

/** Ink a part has when no style gives one; the values of the interface theme. */
export const DEFAULT_INK = { text: "#313949", label: "#616e88", link: "#5464f2", sheet: "#eef1f9" };

function luminance(hex: string): number {
  const channel = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast of two `#rrggbb` colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** WCAG AA: large text, or bold and nearly as large, may have less contrast. */
export const neededContrast = ({ fontSize = 14, weight = 400 }: CanvasStyle): number =>
  fontSize >= 24 || (fontSize >= 19 && weight >= 700) ? 3 : 4.5;

/** The colours text may lie on: the nearest fill from the inside out. */
export function groundOf(styles: readonly (CanvasStyle | undefined)[], page: CanvasPage): string[] {
  for (const style of [...styles, page.style]) {
    if (style?.gradient) return [style.gradient.from, style.gradient.to];
    if (style?.background) return [style.background];
  }
  return [DEFAULT_INK.sheet];
}

/** The lowest contrast of the ink on any of the colours, when it is too low to read well. */
export function weakContrast(
  ink: string,
  ground: readonly string[],
  style: CanvasStyle,
): number | null {
  const lowest = Math.min(...ground.map((colour) => contrast(ink, colour)));
  return lowest + 0.005 < neededContrast(style) ? Math.floor(lowest * 10) / 10 : null;
}
