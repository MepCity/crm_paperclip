import type { PrintSettings } from "./schema";

export const LABEL_SHEETS = [
  "a4-24",
  "a4-21",
  "a4-14",
  "a4-10",
  "letter-30",
  "letter-20",
  "letter-10",
] as const;

const LABEL_GRID = {
  "a4-24": [3, 8],
  "a4-21": [3, 7],
  "a4-14": [2, 7],
  "a4-10": [2, 5],
  "letter-30": [3, 10],
  "letter-20": [2, 10],
  "letter-10": [2, 5],
} as const;

export const DEFAULT_PRINT: PrintSettings = {
  paper: "a4",
  orientation: "portrait",
  margins: [10, 10, 10, 10],
  mode: "page",
  center: false,
  autoWidth: false,
  cuttingLines: false,
};

export function printGeometry(settings: PrintSettings) {
  const letter = settings.paper.startsWith("letter");
  const landscape = settings.orientation === "landscape";
  const [paperWidth, paperHeight] = letter ? [215.9, 279.4] : [210, 297];
  const margins = settings.margins.map((value) =>
    Number.isFinite(value) ? Math.max(0, Math.min(50, value)) : 0,
  );
  const [top = 0, right = 0, bottom = 0, left = 0] = margins;
  const width = (landscape ? paperHeight : paperWidth) - right - left;
  const height = (landscape ? paperWidth : paperHeight) - top - bottom;
  const grid =
    settings.paper === "a4" || settings.paper === "letter" ? [1, 1] : LABEL_GRID[settings.paper];
  const columns = landscape ? grid[1] : grid[0];
  const rows = landscape ? grid[0] : grid[1];
  const fixedLabel = settings.paper === "letter-30";
  return {
    width,
    height,
    columns,
    rows,
    itemWidth:
      settings.mode === "grid"
        ? fixedLabel && !settings.autoWidth
          ? landscape
            ? 25.4
            : 66.675
          : width / columns
        : width,
    itemHeight:
      settings.mode !== "page" && rows > 1
        ? fixedLabel && !settings.autoWidth
          ? landscape
            ? 66.675
            : 25.4
          : height / rows
        : null,
    pageRule: `@page { size: ${letter ? "letter" : "A4"} ${landscape ? "landscape" : "portrait"}; margin: ${margins.map((side) => `${side}mm`).join(" ")}; }`,
  };
}
