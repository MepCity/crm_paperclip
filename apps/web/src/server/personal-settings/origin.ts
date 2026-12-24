/** Whether a write of a personal setting comes from a page of this application. */
export function isValidOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(request.url);
    if (originUrl.origin === requestUrl.origin) return true;
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (host && originUrl.host === host) return true;
    if (process.env.APP_URL && originUrl.origin === new URL(process.env.APP_URL).origin)
      return true;
    return false;
  } catch {
    return false;
  }
}
