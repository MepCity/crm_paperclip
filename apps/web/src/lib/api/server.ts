import { getSession, type OrgContext, parseEnv, requireOrgContext, storedNames } from "@crm/core";
import { getAccessSnapshot, throughChannel } from "@crm/core/access";
import { type ApiApplication, countApiCall } from "@crm/core/api-usage";
import { defaultLanguage } from "@crm/core/default-language";
import {
  errorText,
  ForbiddenError,
  isAppError,
  UnauthenticatedError,
  ValidationError,
} from "@crm/core/errors";
import { schemaGate } from "@crm/core/schema-gate";
import { resolveLanguage, type UiLanguage } from "@/i18n/resolve-language";
import { fromProgram } from "@/lib/access/channel";
import {
  assertRoutePermission,
  isExemptPermission,
  type PermissionRequest,
  type PermissionSpec,
  resolveSpec,
} from "@/lib/access/route-permission";
import { watchSettingRequest } from "@/server/audit-log/record";
import { maintenanceResponse } from "@/server/maintenance";
import { readSavedLanguage } from "@/server/personal-settings/language";
import { errorLocalizer } from "./error-language";
import { routeOf } from "./route-of";
import { encodeError, retryHeaders } from "./wire/errors";

export type ApiHandlerInput<Params extends Record<string, string>> = {
  ctx: OrgContext;
  request: Request;
  params: Params;
  query: Record<string, string>;
  attributeUsage: (application: ApiApplication) => void;
};

type ApiHandler<Params extends Record<string, string>> = (
  input: ApiHandlerInput<Params>,
) => Promise<unknown>;

const NO_STORE = { "Cache-Control": "no-store" };

/** The profile gate for a request whose signed-in organization context is already resolved. */
export async function assertApiPermission(
  ctx: OrgContext,
  spec: PermissionSpec,
  request: PermissionRequest,
): Promise<void> {
  const resolved = resolveSpec(spec, request);
  if (!isExemptPermission(resolved))
    assertRoutePermission(await getAccessSnapshot(ctx), resolved, request);
}

/**
 * Wraps a `/crm/v…` route handler.
 *
 * Checks run in this order, and there is no redirect:
 * 1. Every method other than `GET` must send `Origin` equal to the `APP_URL` origin.
 * 2. A session must exist.
 * 3. The `X-CRM-ORG` header must be present.
 * 4. `requireOrgContext` must resolve that organization for this session.
 * 5. The declared `permission` must pass the profile gate (403 `permission_denied`).
 *
 * A finished change of a setting is noted in the audit log. Every call that belongs to an
 * organization is counted for the page of the API (ADR 0035).
 *
 * A returned `Response` (CSV downloads) is passed through as is; it sets its own headers.
 * `null` becomes 204 with no body. Any other return value becomes 200 JSON.
 * An `AppError` uses the shared error codec. Any other throw is 500 with empty
 * `details`; the cause is logged and is not written on the response.
 * Every other response is `Cache-Control: no-store`. No CORS header is set.
 */
export function apiRoute<Params extends Record<string, string>>(
  handler: ApiHandler<Params>,
  options: { permission: PermissionSpec; orgFromQuery?: boolean },
) {
  return async (request: Request, context: { params?: Promise<Params> }): Promise<Response> => {
    let userId: string | undefined;
    let application: ApiApplication | undefined;
    let count: ((ok: boolean, found: boolean) => void) | undefined;
    if ((await schemaGate().state()) !== "ready") return maintenanceResponse(request);
    try {
      assertSameOrigin(request);
      const session = await getSession(request.headers);
      userId = session?.user.id;
      if (!session) throw new UnauthenticatedError();
      // Only anchor-download routes opt in: a link cannot send the header.
      const orgSlug =
        request.headers.get("X-CRM-ORG") ??
        (options.orgFromQuery ? new URL(request.url).searchParams.get("org") : null);
      if (orgSlug === null || orgSlug.trim() === "") {
        throw new ValidationError({
          organization: [errorText("organizationHeader", "An organization header is required.")],
        });
      }
      const ctx = await requireOrgContext(request.headers, orgSlug);
      const params = (await context.params) ?? ({} as Params);
      count = (ok, found) =>
        countApiCall(ctx, {
          method: request.method.toUpperCase(),
          route: routeOf(new URL(request.url).pathname, params),
          // A name that does not exist is not worth a row of its own.
          ...(found && params.module ? { module: params.module } : {}),
          ...(application ? { application } : {}),
          ok,
        });
      const query = readQuery(request);
      // Profile gate (ADR 0017 §7.1): declared per entry point, runs before the handler.
      await assertApiPermission(ctx, options.permission, { params, query, method: request.method });
      const noteSetting = await watchSettingRequest(request, ctx, params, query);
      const answer = (reader: OrgContext) =>
        handler({
          ctx: reader,
          request,
          params,
          query,
          attributeUsage: (source) => {
            application = source;
          },
        });
      // The order a person chose for names is for their screens; a program gets the stored names.
      const result = await (fromProgram(request)
        ? throughChannel("api", () => answer(storedNames(ctx)))
        : answer(ctx));
      await noteSetting?.(result);
      count(!(result instanceof Response) || result.status < 400, true);
      if (result instanceof Response) return result;
      if (result === null) return new Response(null, { status: 204, headers: NO_STORE });
      return Response.json(result, { status: 200, headers: NO_STORE });
    } catch (error) {
      if (!isAppError(error)) console.error("Unexpected API error", error);
      count?.(false, !(isAppError(error) && error.code === "not_found"));
      const encoded = encodeError(error, errorLocalizer(await errorLanguage(userId)));
      return Response.json(encoded.body, {
        status: encoded.status,
        headers: { ...NO_STORE, ...retryHeaders(encoded.body) },
      });
    }
  };
}

/** The signed-in user's interface language; the default one when unknown or unreadable. */
export async function errorLanguage(userId: string | undefined): Promise<UiLanguage> {
  if (!userId) return defaultLanguage();
  try {
    return resolveLanguage(await readSavedLanguage(userId));
  } catch {
    return defaultLanguage();
  }
}

function assertSameOrigin(request: Request): void {
  if (request.method.toUpperCase() === "GET") return;
  const origin = request.headers.get("Origin");
  const expected = new URL(parseEnv(process.env).APP_URL).origin;
  if (origin !== expected) throw new ForbiddenError();
}

/** First value for each key. Keys the handler does not read are ignored. */
function readQuery(request: Request): Record<string, string> {
  const query = Object.create(null) as Record<string, string>;
  for (const [key, value] of new URL(request.url).searchParams) {
    if (query[key] === undefined) query[key] = value;
  }
  return query;
}
