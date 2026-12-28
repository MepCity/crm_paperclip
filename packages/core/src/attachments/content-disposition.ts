export const ATTACHMENT_DOWNLOAD_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "private, no-store",
});

/** A display basename that can be saved on common file systems. */
export function safeFileName(name: string, fallback: string, maxBytes = 240): string {
  const clean = name
    // biome-ignore lint/suspicious/noControlCharactersInRegex: remove characters that cannot be saved.
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  const encoder = new TextEncoder();
  let size = 0;
  let stem = "";
  for (const character of clean) {
    size += encoder.encode(character).length;
    if (size > maxBytes) break;
    stem += character;
  }
  stem = stem.replace(/[. ]+$/, "").trimStart();
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) return `_${stem}`;
  return stem || fallback;
}

/** Encodes a display basename without allowing quoted-string or header injection. */
export function contentDispositionAttachment(fileName: string): string {
  const base = fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1);
  const name =
    Array.from(base)
      .filter((character) => {
        const code = character.codePointAt(0) ?? 0;
        return code > 0x1f && code !== 0x7f;
      })
      .join("") || "download";
  const fallback = Array.from(name, (character) =>
    /[^\x20-\x7e]|["\\]/.test(character) ? "_" : character,
  ).join("");
  const encoded = Array.from(new TextEncoder().encode(name), (byte) => {
    const character = String.fromCharCode(byte);
    return /^[A-Za-z0-9!#$&+\-.^_`|~]$/.test(character)
      ? character
      : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
