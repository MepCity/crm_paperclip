/**
 * Rules for phone and website values the record form checks before saving (A1-23). The
 * reference's own rule was not observed; these keep obviously broken values out (data safety).
 * The record engine does not apply them: the shared record contract suite writes free text such
 * as "AlphaBeta" into Phone and Website to test text filters (same limit as e-mail, P23 N6).
 *
 * A phone number holds digits with the usual separators — spaces, `+ ( ) - . /` — and may end
 * with an extension (`x12`, `ext. 12`, `dahili 12`); it has at least three digits.
 */
const PHONE = /^\+?[\d\s().\-/]*\d[\d\s().\-/]*(?:\s*(?:x|ext\.?|dahili|dah\.?)\s*\d+)?$/i;

export function isValidPhone(value: string): boolean {
  const text = value.trim();
  if (text === "") return true;
  return PHONE.test(text) && (text.match(/\d/g)?.length ?? 0) >= 3;
}

/**
 * A website is a host name with a dot (or `localhost`), optionally with `http://` or `https://`,
 * a port, a path, a query and a fragment; no spaces and no other scheme.
 */
const WEBSITE =
  /^(?:https?:\/\/)?(?:localhost|(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}]{2,63})(?::\d{1,5})?(?:[/?#]\S*)?$/iu;

export function isValidWebsite(value: string): boolean {
  const text = value.trim();
  if (text === "") return true;
  return WEBSITE.test(text);
}
