export const DEFAULT_TAG_COLOR = "#969696";

/** First entry is "no colour"; the remaining 15 colours form two 8-item rows. */
export const TAG_COLOR_PALETTE: readonly (string | null)[] = [
  null,
  "#f17574",
  "#f48435",
  "#e8a826",
  "#feda62",
  "#a9c027",
  "#63c57d",
  "#1cb9b4",
  "#57b1fd",
  "#879bfc",
  "#d297ee",
  "#fe87bd",
  "#969696",
  "#658ba8",
  "#b88562",
  "#a35164",
];

/** Picks a high-contrast foreground colour (#ffffff or #1a1d21) for a #RRGGBB fill. */
export function tagContrastText(hex: string | null): string | undefined {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const linear = (channel: number) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  const contrastWhite = 1.05 / (luminance + 0.05);
  const contrastDark = (luminance + 0.05) / 0.063;
  return contrastWhite >= contrastDark ? "#ffffff" : "#1a1d21";
}
