/**
 * One rule for comparing user-entered text, shared by list search, filters, global search,
 * lookups, duplicate checks, reports and the search boxes of the web app.
 */

/**
 * Case-folds text so upper and lower case always match. Turkish maps I to ı and İ to i while
 * English maps I to i, and one database holds both languages, so the four i letters share one
 * key: "ILGAZ" finds "ılgaz", "istanbul" finds "İSTANBUL" and "INFO" finds "info". Every other
 * letter keeps its accent: "Sahin" does not match "Şahin".
 */
export function foldCase(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[İIı]/g, "i")
    .toLowerCase()
    .replace(/i\u0307/g, "i");
}

/** Case-insensitive substring test; an empty needle matches everything. */
export function containsText(value: string, needle: string): boolean {
  return foldCase(value).includes(foldCase(needle));
}

export function sameText(left: string, right: string): boolean {
  return foldCase(left) === foldCase(right);
}

const collator = new Intl.Collator("tr", { sensitivity: "accent" });

/** Turkish alphabetical order (Çınar after Cem, Isparta before İstanbul), ignoring case. */
export function compareText(left: string, right: string): number {
  return collator.compare(left, right);
}
