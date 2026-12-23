import { getSession, readBoundedBody } from "@crm/core";
import {
  beginSecondFactor,
  finishSecondFactor,
  newRecoveryCodes,
  turnOffSecondFactor,
} from "@crm/core/security";
import { z } from "zod";
import { exemptRoute } from "@/lib/access/route-permission";
import { actionErrorState } from "@/lib/action-language";
import { isSameOrigin } from "@/lib/api/same-origin";

const text = z.string().max(200);
const input = z.discriminatedUnion("step", [
  z.strictObject({ step: z.literal("begin"), password: text }),
  z.strictObject({ step: z.literal("finish"), code: text }),
  z.strictObject({ step: z.literal("renew"), password: text, code: text }),
  z.strictObject({ step: z.literal("off"), password: text, code: text }),
]);

const answer = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Two-step sign-in of the own account. A route and not a server action, because the development
 * server prints the arguments of actions, and these are passwords and codes.
 */
export const POST = exemptRoute(
  "memberOnly",
  "Everybody secures the account they are signed in with; needs no organization.",
  async (request: Request) => {
    if (!isSameOrigin(request)) return answer({ status: "error" }, 403);
    const session = await getSession(request.headers);
    if (!session) return answer({ status: "error" }, 401);
    const raw = await readBoundedBody(request, 4096);
    let body: unknown;
    try {
      body = JSON.parse(raw ?? "");
    } catch {
      return answer({ status: "error" }, 400);
    }
    const parsed = input.safeParse(body);
    if (!parsed.success) return answer({ status: "error" }, 400);
    const { user } = session;
    const wanted = parsed.data;
    try {
      switch (wanted.step) {
        case "begin":
          return answer({ status: "success", ...(await beginSecondFactor(user, wanted.password)) });
        case "finish":
          return answer({
            status: "success",
            codes: await finishSecondFactor(session, wanted.code),
          });
        case "renew":
          return answer({
            status: "success",
            codes: await newRecoveryCodes(user, wanted.password, wanted.code),
          });
        case "off":
          await turnOffSecondFactor(user, wanted.password, wanted.code);
          return answer({ status: "success" });
      }
    } catch (error) {
      return answer(await actionErrorState(error), 400);
    }
  },
);
