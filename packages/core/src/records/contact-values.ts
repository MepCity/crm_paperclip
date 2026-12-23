/**
 * Rules for phone and website values, the same on every write path (form, API, import, mass
 * update). Both follow the patterns the reference documents for its record API.
 *
 * A phone number is made of groups of ASCII letters and digits. A group may be led by a `.` or
 * `-` and one space, or stand in parentheses; a `+` may lead the number. An extension follows
 * after `,` or `;` and further parts after `#`. Letters are accepted ("555 0100 x12",
 * "555 0100 dahili 12"), other characters such as `!` and `/` are not. JavaScript has no atomic
 * groups, so each is written as a captured lookahead with a back reference; this keeps the match
 * linear.
 */
const PHONE =
  /^\+?(?![.-])(?:(?=((?:[.-]? ?[\da-zA-Z]+)+|(?: ?\((?![.-])(?:[ .-]?[\da-zA-Z]+)+\)(?!\.)(?:[ -]?[\da-zA-Z]+)?)+))\1)+(?=((?:(?:,*;?[\da-zA-Z]+)+(?:(?:#[\da-zA-Z]+)+)?)?))\2[#;]?$/;

export function isValidPhone(value: string): boolean {
  const text = value.trim();
  return text === "" || PHONE.test(text);
}

/**
 * A website is a host with at least one dot, optionally led by `http://`, `https://`, `ftp://` or
 * `www.` (small or capital letters) and followed by a path or a query. Any other scheme has a `:` in the host and is refused.
 */
const WEBSITE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are refused.
  /^(?:(?:https?|ftp):\/\/)?[^\x00-\x19\x22-\x27\x2A-\x2C\x2E\x2F\x3A-\x3F\x5B-\x5E\x60\x7B\x7D-\x7F]+(?:\.[^\x00-\x19\x22\x24-\x2C\x2E\x2F\x3C\x3E\x40\x5B-\x5E\x60\x7B\x7D-\x7F]+)+(?:[/?].*)?$/i;

export function isValidWebsite(value: string): boolean {
  const text = value.trim();
  return text === "" || WEBSITE.test(text);
}
