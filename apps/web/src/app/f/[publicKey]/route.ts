import {
  checkRateLimit,
  computeClientHash,
  createRenderToken,
  generateChallenge,
  getClientIp,
  getEligibleFieldsForModule,
  type OrgContext,
  recordVisit,
  resolvePublicForm,
  systemOrgContext,
  type Transaction,
  withOrg,
} from "@crm/core";
import { namedOptions } from "@/i18n/name-translations";
import { exemptRoute } from "@/lib/access/route-permission";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { visitorLanguage } from "@/lib/public-language";
import {
  renderNotFoundHtml,
  renderRateLimitHtml,
  renderWebformHtml,
} from "@/lib/webform-public-html";
import { shownTranslations } from "@/server/translations/names";

export const dynamic = "force-dynamic";

export const GET = exemptRoute(
  "public",
  "Hosted webform public page",
  async (
    request: Request,
    { params }: { params: Promise<{ publicKey: string }> },
  ): Promise<Response> => {
    const { publicKey } = await params;
    const language = visitorLanguage(request.headers.get("accept-language"));

    const resolved = await resolvePublicForm(publicKey);
    if (!resolved) {
      return new Response(renderNotFoundHtml(language), {
        status: 404,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, max-age=0",
        },
      });
    }

    const ip = getClientIp(request);
    const clientHash = computeClientHash(ip);

    const ctx: OrgContext = {
      orgId: resolved.form.organizationId,
      orgSlug: "public-render",
      orgName: "Public Render",
      userId: "00000000-0000-0000-0000-000000000000",
      role: "member",
    };

    // Rate limit check for render
    const rateLimitCheck = await withOrg(ctx, (tx: Transaction) =>
      checkRateLimit(tx, {
        orgId: resolved.form.organizationId,
        formId: resolved.form.id,
        clientHash,
        isRender: true,
      }),
    );

    if (!rateLimitCheck.allowed) {
      return new Response(renderRateLimitHtml(language), {
        status: 429,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Retry-After": "60",
          "Cache-Control": "no-store, max-age=0",
        },
      });
    }

    // Record visit (location is 'hosted' for hosted form)
    await recordVisit(resolved.form.organizationId, resolved.form.id, "hosted");

    // CSP frame-ancestors
    let frameAncestors = "*";
    if (resolved.version.settings.restrictLocations) {
      const allowlist = resolved.locations.map((l) => l.origin);
      if (allowlist.length === 0) {
        frameAncestors = "'none'";
      } else {
        frameAncestors = `'self' ${allowlist.join(" ")}`;
      }
    }

    // Challenge
    let challengeSvg: string | null = null;
    let challengeHash: string | undefined;
    if (resolved.version.settings.challenge) {
      const ch = generateChallenge();
      challengeSvg = ch.svg;
      challengeHash = ch.challengeHash;
    }

    // Render token
    const token = createRenderToken({
      orgId: resolved.form.organizationId,
      formId: resolved.form.id,
      versionId: resolved.version.id,
      issuedAt: Date.now(),
      challengeHash,
    });

    const numberFormat = await loadOrganizationFormat(undefined);
    const system = systemOrgContext(resolved.form.organizationId);
    const { module } = resolved.form;
    const translations = await shownTranslations(system, language);
    const eligible = await getEligibleFieldsForModule(system, module);
    const html = renderWebformHtml({
      language,
      publicKey,
      formName: resolved.form.name,
      token,
      fields: resolved.version.fields,
      eligibleFields: eligible.map((field) => ({
        ...field,
        picklistOptions: namedOptions(
          translations,
          language,
          module,
          field.apiName,
          field.picklistOptions,
        ),
      })),
      buttonLabel: resolved.version.settings.buttonLabel,
      captureAttribution: resolved.version.settings.captureAttribution,
      challengeSvg,
      numberFormat,
    });

    const headers = new Headers();
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set("Content-Security-Policy", `frame-ancestors ${frameAncestors};`);
    headers.set("Cache-Control", "no-store, max-age=0");
    if (frameAncestors === "'none'") {
      headers.set("X-Frame-Options", "DENY");
    }

    return new Response(html, {
      status: 200,
      headers,
    });
  },
);
