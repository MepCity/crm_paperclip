import { parseEnv } from "@crm/core";

/** Whether a changing request was sent by our own pages; a missing Origin header is refused. */
export const isSameOrigin = (request: Request): boolean =>
  request.headers.get("origin") === new URL(parseEnv(process.env).APP_URL).origin;
