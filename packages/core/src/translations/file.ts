import { AppError, type ErrorText, errorText, ValidationError } from "../errors";
import {
  currentText,
  type ExportScope,
  type NameCatalogue,
  type StoredTranslations,
  TRANSLATION_LANGUAGES,
  type Translation,
  type TranslationLanguage,
  unescapeText,
} from "./model";

export const MAX_TRANSLATION_BYTES = 20_000_000;
export const MAX_TRANSLATION_TEXT = 255;
/** A file with one mistake usually has more; a list this long still fits on the screen. */
const MAX_PROBLEMS = 20;
const LANGUAGE_LINE = "Language";

const escapeText = (text: string) =>
  text.replace(/[\\\n\r]/g, (found) => (found === "\n" ? "\\n" : found === "\r" ? "\\r" : "\\\\"));

/** One `key=text` line for each name, after the line that says which language the file is for. */
export function writeTranslationFile(
  language: TranslationLanguage,
  scope: ExportScope,
  { names }: Pick<NameCatalogue, "names">,
  stored: StoredTranslations,
): string {
  const lines = [`${LANGUAGE_LINE}=${language}`];
  for (const name of names) {
    const text = currentText(stored, name) ?? name.ready;
    if (scope !== "both" && (scope === "translated") !== (text !== undefined)) continue;
    lines.push(`${name.key}=${escapeText(text ?? name.source)}`);
  }
  // The mark tells Windows editors that the file is UTF-8, so Turkish letters survive an edit.
  return `\ufeff${lines.join("\r\n")}\r\n`;
}

export interface TranslationLine {
  line: number;
  key: string;
  text: string;
}
export interface TranslationFile {
  /** Set for a file out of an archive, where a line number alone says too little. */
  name?: string;
  language: TranslationLanguage;
  lines: TranslationLine[];
}

type Problem = { line: number; key: string; text: string; values?: Record<string, string> };
const refuse = (problems: readonly Problem[], name?: string): never => {
  const shown = problems.slice(0, MAX_PROBLEMS).map(({ line, key, text, values }): ErrorText => {
    const place = name ? `${line} (${name})` : String(line);
    const all = { line: place, ...values };
    const english = text.replace(/\{(\w+)\}/g, (_, part: string) => all[part as "line"] ?? "");
    return errorText(key, english, all);
  });
  throw new ValidationError(
    { file: shown },
    errorText(
      "translationFileRefused",
      `Nothing was imported. Lines to correct: ${problems.length}.`,
      { count: problems.length },
    ),
  );
};

function decodeLines(bytes: Uint8Array, name?: string): string[] {
  const [first, second] = bytes;
  const wide =
    first === 0xff && second === 0xfe
      ? "utf-16le"
      : first === 0xfe && second === 0xff
        ? "utf-16be"
        : null;
  if (wide) return new TextDecoder(wide).decode(bytes).split(/\r\n|\n|\r/);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).split(/\r\n|\n|\r/);
  } catch {
    // Read once more without the check, only to name the lines with the unreadable letters.
    const problems = new TextDecoder("utf-8")
      .decode(bytes)
      .split(/\r\n|\n|\r/)
      .flatMap((line, index) =>
        line.includes("\ufffd")
          ? [
              {
                line: index + 1,
                key: "translationLineEncoding",
                text: "Line {line}: the letters cannot be read. Save the file as UTF-8.",
              },
            ]
          : [],
      );
    return refuse(problems, name);
  }
}

/** Where the text of a line begins: the first `=` that is not escaped. */
function separatorOf(line: string): number {
  for (let at = 0; at < line.length; at++) {
    if (line[at] === "\\") at++;
    else if (line[at] === "=") return at;
  }
  return -1;
}

/** The lines of a file. A file that is not ours is refused with the lines that are wrong. */
export function readTranslationFile(bytes: Uint8Array, name?: string): TranslationFile {
  if (bytes.length > MAX_TRANSLATION_BYTES)
    throw new AppError(
      "file_too_large",
      errorText("translationFileSize", "The file is too large."),
    );
  const problems: Problem[] = [];
  const lines: TranslationLine[] = [];
  const seen = new Map<string, number>();
  let language: TranslationLanguage | undefined;
  let begun = false;
  for (const [index, raw] of decodeLines(bytes, name).entries()) {
    const content = raw.trim();
    if (!content || content.startsWith("#")) continue;
    const line = index + 1;
    const at = separatorOf(content);
    const key = content.slice(0, Math.max(at, 0)).trim();
    if (!begun) {
      begun = true;
      const code = key === LANGUAGE_LINE ? content.slice(at + 1).trim() : "";
      language = TRANSLATION_LANGUAGES.find((known) => known === code);
      if (language) continue;
      return refuse(
        [
          {
            line,
            key: "translationLineLanguage",
            text: "Line {line}: a translation file begins with its language, such as Language=tr.",
          },
        ],
        name,
      );
    }
    if (!key) {
      problems.push({
        line,
        key: "translationLineForm",
        text: "Line {line}: this is not a name, an equals sign and its translation.",
      });
      continue;
    }
    const text = unescapeText(content.slice(at + 1)).trim();
    const before = seen.get(key);
    if (before !== undefined)
      problems.push({
        line,
        key: "translationLineRepeated",
        text: "Line {line}: this name is already on line {first}.",
        values: { first: String(before) },
      });
    else if (text.length > MAX_TRANSLATION_TEXT)
      problems.push({
        line,
        key: "translationLineLength",
        text: "Line {line}: a translation has at most {max} characters.",
        values: { max: String(MAX_TRANSLATION_TEXT) },
      });
    // biome-ignore lint/suspicious/noControlCharactersInRegex: exactly these are refused.
    else if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd]/.test(text))
      problems.push({
        line,
        key: "translationLineEncoding",
        text: "Line {line}: the letters cannot be read. Save the file as UTF-8.",
      });
    seen.set(key, before ?? line);
    lines.push({ line, key, text });
  }
  if (problems.length) refuse(problems, name);
  if (!language)
    throw new AppError("empty_file", errorText("translationFileEmpty", "The file is empty."));
  return { ...(name ? { name } : {}), language, lines };
}

export type TranslationChange = readonly [before: Translation | null, after: Translation | null];
export interface TranslationPlan {
  changes: Record<string, TranslationChange>;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  gone: string[];
}

/** What a file changes. A line for a name this organization does not have refuses all of it. */
export function planTranslations(
  file: TranslationFile,
  catalogue: NameCatalogue,
  stored: StoredTranslations,
): TranslationPlan {
  const names = new Map(catalogue.names.map((name) => [name.key, name]));
  const problems: Problem[] = [];
  const plan: TranslationPlan = {
    changes: {},
    added: 0,
    updated: 0,
    removed: 0,
    unchanged: 0,
    gone: [],
  };
  for (const { line, key, text } of file.lines) {
    const name = names.get(key);
    if (!name) {
      if (catalogue.gone(key)) plan.gone.push(key);
      else
        problems.push({
          line,
          key: "translationLineUnknown",
          text: "Line {line}: there is no such name here: {name}",
          values: { name: key.length > 100 ? `${key.slice(0, 100)}…` : key },
        });
      continue;
    }
    const before = Object.hasOwn(stored, key) ? (stored[key] ?? null) : null;
    // Lines are read without the spaces around their text.
    const standard = (name.ready ?? name.source).trim();
    const current = currentText(stored, name);
    if (text === (current ?? standard) || (!text && !before)) {
      plan.unchanged++;
      continue;
    }
    // An empty line, or the wording shown anyway, takes the organization's own one away.
    const after = !text || text === standard ? null : ([name.source, text] as const);
    if (!after && !before) plan.unchanged++;
    else {
      plan.changes[key] = [before, after];
      plan[after ? (before ? "updated" : "added") : "removed"]++;
    }
  }
  if (problems.length) refuse(problems, file.name);
  return plan;
}
