"use client";

/** The page a settings page was opened from, so that it can offer the way back. */
export interface SettingsReturn {
  href: string;
  /** Name of the record or list, as the person saw it. */
  name: string;
}

const storageKey = (orgSlug: string) => `crm:settings-return:${orgSlug}`;

export function rememberSettingsReturn(orgSlug: string, page: SettingsReturn): void {
  try {
    sessionStorage.setItem(storageKey(orgSlug), JSON.stringify(page));
  } catch {
    // Without storage the browser's own Back button is the way back.
  }
}

export function readSettingsReturn(orgSlug: string): SettingsReturn | null {
  try {
    const page = JSON.parse(sessionStorage.getItem(storageKey(orgSlug)) ?? "null") as unknown;
    if (typeof page !== "object" || page === null) return null;
    const { href, name } = page as Record<string, unknown>;
    // Only pages of this organization: the value could have been edited in the browser.
    return typeof href === "string" &&
      href.startsWith(`/crm/${encodeURIComponent(orgSlug)}/tab/`) &&
      typeof name === "string"
      ? { href, name }
      : null;
  } catch {
    return null;
  }
}

export function forgetSettingsReturn(orgSlug: string): void {
  try {
    sessionStorage.removeItem(storageKey(orgSlug));
  } catch {
    // Nothing was stored then.
  }
}
