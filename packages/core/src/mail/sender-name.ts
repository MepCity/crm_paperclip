/** A display name is a label for the authenticated address. */
export function mailSenderName(name: string | null | undefined): string | undefined {
  if (!name || /[<>@]|=\?/u.test(name.normalize("NFKC"))) return undefined;
  const clean = name
    // biome-ignore lint/suspicious/noControlCharactersInRegex: header labels cannot contain controls.
    .replace(/[\u0000-\u001f\u007f-\u009f\p{Cf}\u2028\u2029]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return [...clean].slice(0, 255).join("").trimEnd() || undefined;
}

export const organizationSenderId = (addressId: string) => `organization:${addressId}`;
export const organizationAddressId = (senderId: string) =>
  senderId.startsWith("organization:") ? senderId.slice("organization:".length) : null;
