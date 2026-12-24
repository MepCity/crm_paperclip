import { readBoundedBody, systemOrgContext, withOrg } from "@crm/core";
import {
  checkRateLimit,
  computeClientHash,
  countAbVisitor,
  getClientIp,
  isProgram,
  resolvePublicForm,
  verifyRenderToken,
} from "@crm/core/webforms";
import { z } from "zod";
import { exemptRoute } from "@/lib/access/route-permission";

export const dynamic = "force-dynamic";

const LIFETIME_MS = 2 * 60 * 60 * 1000;
const note = z.object({ token: z.string().max(4000), step: z.enum(["seen", "started"]) });

/** A page of an A/B test tells that somebody has it open. The answer never tells what was counted. */
export const POST = exemptRoute(
  "public",
  "Visitors of a web form A/B test",
  async (
    request: Request,
    { params }: { params: Promise<{ publicKey: string }> },
  ): Promise<Response> => {
    const done = new Response(null, { status: 204 });
    const text = await readBoundedBody(request, 8 * 1024);
    let body: unknown;
    try {
      body = JSON.parse(text ?? "");
    } catch {
      return new Response(null, { status: 400 });
    }
    const parsed = note.safeParse(body);
    if (!parsed.success) return new Response(null, { status: 400 });
    if (isProgram(request.headers)) return done;
    const token = verifyRenderToken(parsed.data.token);
    if (!token.ok || !token.payload.ab || Date.now() - token.payload.issuedAt > LIFETIME_MS)
      return done;
    const resolved = await resolvePublicForm((await params).publicKey);
    if (token.payload.orgId !== resolved?.orgId || token.payload.formId !== resolved.form.id)
      return done;
    const { orgId, form } = resolved;
    const limit = await withOrg(systemOrgContext(orgId), (tx) =>
      checkRateLimit(tx, {
        orgId,
        formId: form.id,
        clientHash: computeClientHash(getClientIp(request)),
        isNote: true,
      }),
    );
    if (!limit.allowed)
      return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
    await countAbVisitor(orgId, token.payload.ab, { step: parsed.data.step });
    return done;
  },
);
