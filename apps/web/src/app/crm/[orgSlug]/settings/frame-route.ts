/** The setup home and standalone editors draw their own layout. */
export function hasSettingsFrame(orgSlug: string, pathname: string): boolean {
  const root = `/crm/${orgSlug}/settings/`;
  if (!pathname.startsWith(root)) return false;
  const page = pathname.slice(root.length).replace(/\/$/, "");
  if (!page) return false;
  const standalone =
    /^(?:canvas|ui-builder|commandcenter\/journey-builder)\/[^/]+$/.test(page) ||
    (page !== "webforms/help" && /^webforms\/[^/]+(?:\/embed)?$/.test(page));
  return !standalone;
}
