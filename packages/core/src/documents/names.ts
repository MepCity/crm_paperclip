import { ValidationError } from "../errors";

export const DOCUMENT_NAME_MAX = 255;

/** Control characters, and marks that make a name read differently from what it is. */
const UNSAFE = /[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u;

/** One path segment: safe in a header, a path and on screen. Throws a `name` field error. */
export function cleanDocumentName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.normalize("NFC").trim() : "";
  const fail = (message: string): never => {
    throw new ValidationError({ name: [message] });
  };
  if (!name) return fail("Enter a name.");
  if (name.length > DOCUMENT_NAME_MAX) {
    return fail(`A name can have at most ${DOCUMENT_NAME_MAX} characters.`);
  }
  if (name === "." || name === ".." || /[\\/]/.test(name) || UNSAFE.test(name)) {
    return fail("A name cannot contain slashes or hidden characters.");
  }
  return name;
}

function split(name: string): [stem: string, extension: string] {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

/** `Report.pdf` → `Report (1).pdf`: the first free name next to the taken ones. */
export function freeDocumentName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  const [stem, extension] = split(name);
  for (let n = 1; ; n++) {
    const suffix = ` (${n})${extension}`;
    const next = stem.slice(0, DOCUMENT_NAME_MAX - suffix.length) + suffix;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** A renamed file keeps its type; a new name without the extension gets it back. */
export function renamedFile(current: string, raw: unknown): string {
  const next = cleanDocumentName(raw);
  const extension = split(current)[1];
  if (split(next)[1].toLowerCase() === extension.toLowerCase()) return next;
  if (split(next)[1] === "" || !/^\.[a-z0-9]{1,5}$/i.test(split(next)[1])) {
    return cleanDocumentName(next + extension);
  }
  throw new ValidationError({ name: [`The file type (${extension}) cannot be changed.`] });
}
