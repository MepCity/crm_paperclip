/** Another address after every change, so that no browser keeps showing the old picture. */
export const logoPath = (orgSlug: string, version: string) =>
  `/crm/v2.2/org/logo?org=${encodeURIComponent(orgSlug)}&v=${encodeURIComponent(version)}`;
