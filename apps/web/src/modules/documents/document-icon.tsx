import { Icons } from "@/components/ui/icon";
import { fileCategory } from "./file-types";
import type { DocumentItem } from "./port";

export function DocumentIcon({
  item,
  className = "size-7",
}: {
  item: Pick<DocumentItem, "kind" | "name">;
  className?: string;
}) {
  const category = fileCategory(item);
  if (category === "folders") {
    return (
      <Icons.folder
        fill="currentColor"
        className={`${className} shrink-0 text-success`}
        aria-hidden="true"
      />
    );
  }
  const tone =
    category === "pdf"
      ? "text-danger"
      : category === "spreadsheets"
        ? "text-success"
        : category === "images"
          ? "text-accent-blue"
          : "text-text-muted";
  return <Icons.file className={`${className} shrink-0 ${tone}`} aria-hidden="true" />;
}
