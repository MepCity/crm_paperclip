/**
 * Two rules for user-entered text. `foldCase` decides whether two values are the same: filters,
 * duplicate and unique checks, imports and reports. `searchKey` decides whether typed text finds
 * a value: global search, list search, record pickers and portal lists.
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

/**
 * The text of a stored file: UTF-8, or Windows-1254 as Turkish spreadsheets and editors save it.
 * With `cut` the bytes are only the beginning of the file and may end inside a character.
 */
export function decodeTextFile(bytes: Uint8Array, { cut = false } = {}): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: cut });
  } catch {
    return new TextDecoder("windows-1254").decode(bytes);
  }
}

/** Case-insensitive substring test; an empty needle matches everything. */
export function containsText(value: string, needle: string): boolean {
  return foldCase(value).includes(foldCase(needle));
}

export function sameText(left: string, right: string): boolean {
  return foldCase(left) === foldCase(right);
}

/**
 * `foldCase` without accents, for finding only: "sahin" finds "Şahin" and "şahin" finds "Sahin".
 * Never use it to decide that two values are equal.
 */
export function searchKey(value: string): string {
  const folded = foldCase(value);
  // Most stored text is plain ASCII once folded; decomposing it would change nothing.
  return /[^\0-\x7f]/.test(folded)
    ? folded.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    : folded;
}

/** Accent-free substring test for typed text; an empty needle matches everything. */
export function findsText(value: string, needle: string): boolean {
  return searchKey(value).includes(searchKey(needle));
}

/** The words of a global search, as search keys. Punctuation around a word does not count. */
export function searchTerms(text: string): string[] {
  const words = searchKey(text).split(/\s+/).filter(Boolean);
  const bare = words.map((word) => word.replace(/^[.,;:"'()]+|[.,;:"'()]+$/g, "")).filter(Boolean);
  return [...new Set(bare.length ? bare : words)];
}

const wordCharacter = /[\p{L}\p{N}]/u;

/** Whether a word of `key` (a search key) begins with `term`; "mail" finds "info@mail.com". */
export function hasWordStart(key: string, term: string): boolean {
  const anywhere = !wordCharacter.test(term.charAt(0));
  for (let at = key.indexOf(term); at !== -1; at = key.indexOf(term, at + 1))
    if (anywhere || at === 0 || !wordCharacter.test(key.charAt(at - 1))) return true;
  return false;
}

const collator = new Intl.Collator("tr", { sensitivity: "accent" });

/** Turkish alphabetical order (Çınar after Cem, Isparta before İstanbul), ignoring case. */
export function compareText(left: string, right: string): number {
  return collator.compare(left, right);
}
