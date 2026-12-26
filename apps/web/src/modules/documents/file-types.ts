import type { DocumentItem } from "./port";

/** Mirrors the server's per-file limit and allow-list; the server has the last word. */
export const MAX_DOCUMENT_BYTES = 100_000_000;
const EXTENSIONS = [
  "pdf",
  "txt",
  "csv",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "docx",
  "xls",
  "xlsx",
  "pptx",
];
export const ACCEPTED_FILES = EXTENSIONS.map((extension) => `.${extension}`).join(",");

export const FILE_FILTERS = [
  "folders",
  "documents",
  "spreadsheets",
  "presentations",
  "pdf",
  "images",
] as const;
export type FileFilter = (typeof FILE_FILTERS)[number];

const extensionOf = (name: string) =>
  name.includes(".") ? (name.split(".").pop() ?? "").toLowerCase() : "";

export type UploadProblem = "tooLarge" | "typeNotAllowed" | "emptyFile";

export function uploadProblem(file: { name: string; size: number }): UploadProblem | null {
  if (!EXTENSIONS.includes(extensionOf(file.name))) return "typeNotAllowed";
  if (file.size === 0) return "emptyFile";
  return file.size > MAX_DOCUMENT_BYTES ? "tooLarge" : null;
}

export function fileCategory(item: Pick<DocumentItem, "kind" | "name">): FileFilter {
  if (item.kind === "folder") return "folders";
  switch (extensionOf(item.name)) {
    case "pdf":
      return "pdf";
    case "xls":
    case "xlsx":
    case "csv":
      return "spreadsheets";
    case "pptx":
      return "presentations";
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
      return "images";
    default:
      return "documents";
  }
}

/** How a file is shown in the page. The type comes from this list, never from the file. */
export type PreviewKind =
  | { kind: "image"; mediaType: string }
  | { kind: "pdf"; mediaType: "application/pdf" }
  | { kind: "text" }
  | null;

export function previewKind(name: string): PreviewKind {
  switch (extensionOf(name)) {
    case "png":
      return { kind: "image", mediaType: "image/png" };
    case "jpg":
    case "jpeg":
      return { kind: "image", mediaType: "image/jpeg" };
    case "gif":
      return { kind: "image", mediaType: "image/gif" };
    case "pdf":
      return { kind: "pdf", mediaType: "application/pdf" };
    case "txt":
    case "csv":
      return { kind: "text" };
    default:
      return null;
  }
}

export function formatSize(bytes: number, locale: string): string {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: units[unit],
    unitDisplay: "short",
    maximumFractionDigits: unit === 0 || value >= 100 ? 0 : 1,
  }).format(value);
}
