import {
  type OrgContext,
  organizationSystemContext,
  parseEnv,
  readBoundedBody,
  withOrg,
} from "@crm/core";
import { InMemoryJobQueue } from "@crm/core/jobs";
import { registrationObserver } from "@crm/core/partners";
import {
  checkPortalCsrf,
  clearPortalCookie,
  createFixtureContactReader,
  createPortalAdminService,
  createPortalAuthService,
  createPortalDataService,
  createPortalMailJobCatalog,
  createQueuedPortalMailer,
  isSecureAppUrl,
  PORTAL_RESPONSE_HEADERS,
  type PortalAdminService,
  type PortalAuthService,
  type PortalContactModule,
  type PortalDataResult,
  type PortalDataService,
  type PortalPrincipal,
  portalContactDeleteObserver,
  readPortalCookie,
  serializePortalCookie,
} from "@crm/core/portals";
import { combineWriteObservers } from "@crm/core/records/write-observer";
import { signalWriteObserver } from "@crm/core/signals";
import { getClientIp } from "@crm/core/webforms";
import { and, eq, schema } from "@crm/db";
import { localizedFieldErrors } from "@/lib/api/error-language";
import { assertUnlockedForRules, getApprovals } from "@/lib/approvals";
import { assignOwner, getAutomation } from "@/lib/automation";
import { getCustomizationCoordinator } from "@/lib/customization";
import { getJourneys } from "@/lib/journeys";
import { visitorLanguage } from "@/lib/public-language";
import { getSignals } from "@/lib/signals";
import { incentives } from "@/server/incentives";
import { recipientGuard } from "@/server/mail/sending";

/**
 * Portal composition (ADR 0019a). Portal handlers read only the portal cookie; member
 * cookies are never consulted here, and member routes never read the portal cookie.
 */
let mailer: ReturnType<typeof createQueuedPortalMailer> | undefined;
let auth: PortalAuthService | undefined;
let admin: PortalAdminService | undefined;
let partnerAdmin: PortalAdminService | undefined;
let data: PortalDataService | undefined;

/** Staging mailer: queue + outbox in memory; no provider is connected (same as member mail). */
export function getPortalMailer(): ReturnType<typeof createQueuedPortalMailer> {
  mailer ??= createQueuedPortalMailer({
    queue: new InMemoryJobQueue(createPortalMailJobCatalog()),
    assertMaySend: async (orgId, to) => {
      await recipientGuard([{ address: to }], orgId);
    },
  });
  return mailer;
}

export function getPortalAuth(): PortalAuthService {
  auth ??= createPortalAuthService({
    mailer: getPortalMailer(),
    appUrl: appUrl(),
    contacts: createFixtureContactReader(getCustomizationCoordinator()),
  });
  return auth;
}

export function getPortalAdmin(): PortalAdminService {
  admin ??= createPortalAdminService({
    mailer: getPortalMailer(),
    appUrl: appUrl(),
    contacts: createFixtureContactReader(getCustomizationCoordinator()),
  });
  return admin;
}

/** The logins of partners (ADR 0047): the same portal, another permission and other people. */
export function getPartnerPortalAdmin(): PortalAdminService {
  partnerAdmin ??= createPortalAdminService({
    audience: "Partner_Contacts",
    mailer: getPortalMailer(),
    appUrl: appUrl(),
    contacts: createFixtureContactReader(getCustomizationCoordinator()),
  });
  return partnerAdmin;
}

/**
 * Test/staging only: the last invite or reset mail of a login. In production a token travels
 * through its email alone (ADR 0019a §1/§5), so there is never one here.
 */
export async function stagingPortalLink(
  ctx: OrgContext,
  identityId: string,
  recordModule: PortalContactModule,
) {
  if (process.env.NODE_ENV === "production" && !process.env.E2E_PORT) return null;
  const [identity] = await withOrg(ctx, (tx) =>
    tx
      .select({ email: schema.portalIdentities.email })
      .from(schema.portalIdentities)
      .where(
        and(
          eq(schema.portalIdentities.organizationId, ctx.orgId),
          eq(schema.portalIdentities.recordModule, recordModule),
          eq(schema.portalIdentities.id, identityId),
        ),
      ),
  );
  const mail = [...getPortalMailer().outbox.values()]
    .filter(
      (one) =>
        one.kind !== "registration" &&
        one.orgId === ctx.orgId &&
        one.to.toLowerCase() === identity?.email.toLowerCase(),
    )
    .at(-1);
  return mail
    ? {
        link: mail.text.match(/(https?:\/\/[^\s]+#t=[A-Za-z0-9_-]+)/)?.[1] ?? null,
        token: mail.text.match(/#t=([A-Za-z0-9_-]+)/)?.[1] ?? null,
        kind: mail.kind,
        to: mail.to,
      }
    : null;
}

/** Portal data access (ADR 0019a §3–§4); writes fire the same observers as member writes. */
export function getPortalData(): PortalDataService {
  data ??= createPortalDataService({
    schema: getCustomizationCoordinator(),
    writeObserver: (ctx) =>
      combineWriteObservers(
        {
          ...getApprovals().writeObserver(ctx),
          // The visitor is not the member the write is stamped with, who may be the approver.
          assertEditable: ({ module, ids, operation }) =>
            assertUnlockedForRules(ctx, module, ids, operation),
        },
        getJourneys().writeObserver(ctx),
        portalContactDeleteObserver(ctx),
        getAutomation().observer(ctx),
        signalWriteObserver(ctx, getSignals().raise, { portal: true }),
        registrationObserver(ctx, { portal: true }),
        incentives().observer(ctx),
      ),
    assignOwner: async (orgId, module, ruleId, fields) =>
      assignOwner(await organizationSystemContext(orgId), module, ruleId, fields),
  });
  return data;
}

/**
 * Authenticates the portal session (per-session rate limit inside, ADR 0019a §2.5) and runs
 * a data operation. 401 clears the cookie; data failures keep their 404/422 body.
 */
export async function withPortalSession<T>(
  ctx: PortalRequestContext,
  work: (principal: PortalPrincipal) => Promise<PortalDataResult<T>>,
): Promise<Response> {
  const result = await getPortalAuth().authenticate(ctx.slug, ctx.token, { ip: ctx.ip });
  if (!result.ok) {
    return portalJson(
      { message: result.message },
      result.status,
      result.status === 401 ? { setCookie: clearedCookie() } : {},
    );
  }
  const outcome = await work(result.principal);
  if (!outcome.ok) {
    // English keeps the original wording; the page says which language it is in.
    const language = visitorLanguage(ctx.request.headers.get("accept-language"));
    const error = outcome.status === 422 ? outcome.error : undefined;
    return portalJson(
      error ? { ...outcome.body, errors: localizedFieldErrors(error, language) } : outcome.body,
      outcome.status,
    );
  }
  return portalJson(outcome.data, outcome.status);
}

export function appUrl(): string {
  return parseEnv(process.env).APP_URL;
}

const MAX_BODY = 16 * 1024;

export interface PortalRequestContext {
  request: Request;
  slug: string;
  appUrl: string;
  ip: string;
  /** The portal cookie value, if any. */
  token: string | null;
  /** Parsed JSON body (non-GET only). */
  body: Record<string, unknown>;
}

export function portalJson(
  body: unknown,
  status = 200,
  extra: { setCookie?: string } = {},
): Response {
  const headers = new Headers(PORTAL_RESPONSE_HEADERS);
  if (extra.setCookie) headers.append("Set-Cookie", extra.setCookie);
  if (status === 204) return new Response(null, { status, headers });
  return Response.json(body, { status, headers });
}

export function sessionCookie(token: string): string {
  return serializePortalCookie(appUrl(), token);
}

export function clearedCookie(): string {
  return clearPortalCookie(appUrl());
}

/**
 * Wraps a portal route: production refuses plain http, CSRF (Origin + JSON) on every
 * non-GET request, fixed security headers, no member authority (ADR 0019a §1.4, §1.7).
 */
export function portalHandler(
  handler: (ctx: PortalRequestContext) => Promise<Response>,
): (request: Request, context: { params: Promise<{ slug: string }> }) => Promise<Response> {
  return async (request, context) => {
    try {
      const base = appUrl();
      const isProduction = process.env.NODE_ENV === "production" && !process.env.E2E_PORT;
      if (isProduction && !isSecureAppUrl(base)) {
        return portalJson({ message: "Portal unavailable." }, 503);
      }
      const csrf = checkPortalCsrf(request, base);
      if (csrf) return portalJson({ message: csrf.message }, csrf.status);
      const { slug } = await context.params;
      let body: Record<string, unknown> = {};
      const method = request.method.toUpperCase();
      if (method !== "GET" && method !== "HEAD") {
        const raw = await readBoundedBody(request, MAX_BODY);
        if (raw === null) return portalJson({ message: "Request too large." }, 413);
        if (raw.trim() !== "") {
          try {
            const parsed: unknown = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              return portalJson({ message: "Invalid request body." }, 400);
            }
            body = parsed as Record<string, unknown>;
          } catch {
            return portalJson({ message: "Invalid request body." }, 400);
          }
        }
      }
      return await handler({
        request,
        slug,
        appUrl: base,
        ip: getClientIp(request),
        token: readPortalCookie(request.headers, base),
        body,
      });
    } catch (error) {
      console.error("Unexpected portal error", error);
      return portalJson({ message: "Something went wrong." }, 500);
    }
  };
}

/** Tokens travel only in the JSON body; a token in the query string is refused (§2.2). */
export function hasQueryToken(request: Request): boolean {
  const params = new URL(request.url).searchParams;
  return params.has("t") || params.has("token");
}
