/** Attributes that carry nothing the reader would miss. */
const SILENT = new Set(["target", "rel", "data-image"]);

function parts(html: string): Map<string, number> {
  const counts = new Map<string, number>();
  const count = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1);
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const element of page.querySelectorAll("*")) {
    const tag = element.localName;
    if (tag === "html" || tag === "head" || tag === "body") continue;
    count(tag === "font" ? "span" : tag);
    if (tag === "font") continue;
    for (const { name, value } of element.attributes) {
      if (name === "style") {
        for (const declaration of value.split(";")) if (declaration.trim()) count("style");
      } else if (!SILENT.has(name)) count(`@${name}`);
    }
  }
  return counts;
}

/** Whether cleaning took something out of the code a person wrote. */
export function losesSource(source: string, cleaned: string): boolean {
  const kept = parts(cleaned);
  return [...parts(source)].some(([name, count]) => (kept.get(name) ?? 0) < count);
}
