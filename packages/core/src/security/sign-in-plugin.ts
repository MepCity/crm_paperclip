import { randomBytes } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie, expireCookie, setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { recordLogin } from "../audit-log/record-login";
import { CLIENT_IP_HEADER } from "../http/client-ip";
import { hasSecondFactor, useSecondFactor } from "./second-factor";

export const SECOND_FACTOR_PATH = "/sign-in/second-factor";
const COOKIE = "second_factor";
const LIFETIME_SECONDS = 10 * 60;
const identifier = (token: string) => `second-factor:${token}`;

/**
 * The step between the right password and a session. The library has made a session by the time it
 * calls us, so that one is thrown away and only a pass for the second step leaves the server.
 */
export const secondFactorSignIn = {
  id: "crm-second-factor",
  hooks: {
    after: [
      {
        matcher: (context) => context.path === "/sign-in/email",
        handler: createAuthMiddleware(async (ctx) => {
          const created = ctx.context.newSession;
          if (!created || !(await hasSecondFactor(created.user.id))) return;
          deleteSessionCookie(ctx, true);
          await ctx.context.internalAdapter.deleteSession(created.session.token);
          ctx.context.setNewSession(null);
          const token = randomBytes(32).toString("base64url");
          await ctx.context.internalAdapter.createVerificationValue({
            value: created.user.id,
            identifier: identifier(token),
            expiresAt: new Date(Date.now() + LIFETIME_SECONDS * 1000),
          });
          const cookie = ctx.context.createAuthCookie(COOKIE, { maxAge: LIFETIME_SECONDS });
          await ctx.setSignedCookie(cookie.name, token, ctx.context.secret, cookie.attributes);
          return ctx.json({ secondFactor: true });
        }),
      },
    ],
  },
  endpoints: {
    signInSecondFactor: createAuthEndpoint(
      SECOND_FACTOR_PATH,
      { method: "POST", body: z.object({ code: z.string().min(1).max(40) }) },
      async (ctx) => {
        const cookie = ctx.context.createAuthCookie(COOKIE, { maxAge: LIFETIME_SECONDS });
        const over = () =>
          new APIError("UNAUTHORIZED", {
            code: "SECOND_FACTOR_EXPIRED",
            message: "Sign in with your password again.",
          });
        const token = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
        const { internalAdapter } = ctx.context;
        const pass = token ? await internalAdapter.findVerificationValue(identifier(token)) : null;
        if (!token || !pass || new Date(pass.expiresAt) <= new Date()) throw over();
        const result = await useSecondFactor(pass.value, ctx.body.code);
        // Not awaited, as after the password (`auth/index.ts`).
        void recordLogin({
          user: { id: pass.value },
          outcome: result === "ok" ? "success" : "failed",
          ipAddress: ctx.headers?.get(CLIENT_IP_HEADER) ?? null,
          userAgent: ctx.headers?.get("user-agent") ?? null,
        }).catch((error) => console.error("auth: the sign-in was not noted", error));
        if (result !== "ok")
          throw new APIError(result === "locked" ? "TOO_MANY_REQUESTS" : "UNAUTHORIZED", {
            code: result === "locked" ? "SECOND_FACTOR_LOCKED" : "SECOND_FACTOR_WRONG",
            message: "The code was not accepted.",
          });
        const used = await internalAdapter.consumeVerificationValue(identifier(token));
        const user = used && (await internalAdapter.findUserById(used.value));
        if (!user) throw over();
        const short = await ctx.getSignedCookie(
          ctx.context.authCookies.dontRememberToken.name,
          ctx.context.secret,
        );
        const session = await internalAdapter.createSession(user.id, Boolean(short));
        await setSessionCookie(ctx, { session, user }, Boolean(short));
        expireCookie(ctx, cookie);
        return ctx.json({ status: true });
      },
    ),
  },
} satisfies BetterAuthPlugin;
