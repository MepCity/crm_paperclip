import { randomBytes } from "node:crypto";
import { schema } from "@crm/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { recordLogin } from "../audit-log/record-login";
import { getDb } from "../database";
import { type Env, parseEnv } from "../env";
import { ConflictError, errorText, UnauthenticatedError } from "../errors";
import { readBoundedBody } from "../http/body";
import { CLIENT_IP_HEADER, clientAddress, isProxyTrusted } from "../http/client-ip";
import { invitedPasswordRules } from "../security/effective";
import { isSessionOver } from "../security/entry";
import { type PasswordFault, passwordFaults } from "../security/model";
import { checkNewPassword, notePasswordStrength } from "../security/passwords";
import { SECOND_FACTOR_PATH, secondFactorSignIn } from "../security/sign-in-plugin";
import { adminResetPerson, claimAdminResetLink, voidAdminResetLinks } from "./admin-reset";
import { DEV_ADMIN_EMAIL, isDevLoginEnabled } from "./dev-login";
import {
  deliverPasswordReset,
  isPasswordResetAvailable,
  PASSWORD_RESET_TTL_SECONDS,
} from "./password-reset";
import { type AuthThrottleKind, checkAuthThrottle } from "./throttle";

export type SessionUser = { id: string; email: string; name: string };
export type Session = { user: SessionUser; sessionId: string; expiresAt: Date };

export function secureCookies(appUrl: string): boolean {
  return new URL(appUrl).protocol === "https:";
}

const MAX_AUTH_BODY = 8 * 1024;
/** Posts that carry a credential: their body is read here first and each has its own throttle. */
const CREDENTIAL_POSTS: Record<string, AuthThrottleKind> = {
  "/sign-in/email": "sign-in",
  "/sign-up/email": "sign-up",
  "/request-password-reset": "reset-request",
  "/reset-password": "reset",
  "/change-password": "password",
  [SECOND_FACTOR_PATH]: "second-factor",
};

const PASSWORD_LENGTH = { min: 10, max: 128 } as const;

export function createAuth(env: Env) {
  return betterAuth({
    baseURL: env.APP_URL,
    basePath: "/api/auth",
    secret: env.APP_SECRET,
    database: drizzleAdapter(getDb(), { provider: "pg", schema }),
    trustedOrigins: [new URL(env.APP_URL).origin],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_LENGTH.min,
      maxPasswordLength: PASSWORD_LENGTH.max,
      requireEmailVerification: false,
      resetPasswordTokenExpiresIn: PASSWORD_RESET_TTL_SECONDS,
      // Whoever knew the old password is signed out everywhere.
      revokeSessionsOnPasswordReset: true,
      // Not awaited: the answer must not take longer for an address that has an account.
      sendResetPassword: async ({ user, token }) => {
        void deliverPasswordReset(user, token, env.APP_URL).catch(() =>
          console.error("auth: a password reset mail was not handed over"),
        );
      },
      // The other links this person still has open die with the one that was used.
      onPasswordReset: async ({ user }) => {
        await getDb().delete(schema.verifications).where(eq(schema.verifications.value, user.id));
        await voidAdminResetLinks(user.id);
      },
    },
    plugins: [secondFactorSignIn],
    // Unused, and one more place to try passwords at.
    disabledPaths: ["/verify-password"],
    user: { modelName: "users" },
    session: { modelName: "sessions", cookieCache: { enabled: false } },
    account: { modelName: "accounts" },
    // Only a hash of a reset token is stored.
    verification: { modelName: "verifications", storeIdentifier: "hashed" },
    advanced: {
      useSecureCookies: secureCookies(env.APP_URL),
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: secureCookies(env.APP_URL),
      },
      database: { generateId: false },
      disableCSRFCheck: false,
      disableOriginCheck: false,
      // The client IP is injected by handleAuthRequest from the trusted-proxy aware resolver;
      // a caller-supplied value is always overwritten or removed first.
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    rateLimit: {
      // Per-IP limits need a trustworthy IP; without TRUST_PROXY every caller would share one
      // bucket. handleAuthRequest's own per-account throttle always applies.
      enabled: isProxyTrusted(process.env),
      storage: "memory",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 5 },
        "/reset-password": { window: 60, max: 10 },
        [SECOND_FACTOR_PATH]: { window: 60, max: 10 },
      },
    },
  });
}

let auth: ReturnType<typeof createAuth> | undefined;
function getAuth() {
  auth ??= createAuth(parseEnv(process.env));
  return auth;
}

function isProductionRuntime(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV === "production" && !env.E2E_PORT;
}

/**
 * Registration is invite-only in production (as in the reference CRM): an address may sign up
 * only while a pending invitation exists for it. `ALLOW_PUBLIC_SIGNUP=true` reopens it for a
 * deployment that bootstraps its first organisation. Local development and tests stay open.
 */
export async function isSignUpAllowed(email: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (!isProductionRuntime(env)) return true;
  if (env.ALLOW_PUBLIC_SIGNUP?.trim().toLowerCase() === "true") return true;
  const [row] = await getDb()
    .select({ id: schema.invitations.id })
    .from(schema.invitations)
    .where(
      and(
        sql`lower(${schema.invitations.email}) = ${email}`,
        isNull(schema.invitations.acceptedAt),
        isNull(schema.invitations.revokedAt),
        gt(schema.invitations.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return Boolean(row);
}

let reservedGuard: Promise<void> | undefined;
/**
 * Outside the dev gate the reserved development account must not be able to sign in even if a
 * local database was deployed: its credentials and sessions are removed once per process.
 */
export function guardReservedDevAccount(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (isDevLoginEnabled(env)) return Promise.resolve();
  reservedGuard ??= (async () => {
    try {
      const db = getDb();
      const [user] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, DEV_ADMIN_EMAIL));
      if (!user) return;
      await db.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
      await db.delete(schema.accounts).where(eq(schema.accounts.userId, user.id));
      console.error("auth: removed the reserved development account credentials");
    } catch (error) {
      reservedGuard = undefined;
      console.error("auth: reserved account guard failed", error);
    }
  })();
  return reservedGuard;
}

export function resetReservedGuardForTests(): void {
  reservedGuard = undefined;
}

const INVALID_LOGIN = {
  code: "INVALID_EMAIL_OR_PASSWORD",
  message: "Invalid email or password.",
};

const isAcceptableLength = (password: unknown): password is string =>
  typeof password === "string" &&
  password.length >= PASSWORD_LENGTH.min &&
  password.length <= PASSWORD_LENGTH.max;

/** Which rules of the person's organizations a new password breaks. */
const passwordRefused = (faults: PasswordFault[]) =>
  Response.json(
    { code: "PASSWORD_RULES", message: "The password does not meet the rules.", faults },
    { status: 400 },
  );

/** Whose password a reset token of either kind would set, without using it up. */
async function personOfResetToken(token: string): Promise<{ id: string; email: string } | null> {
  if (!token) return null;
  const { internalAdapter } = await getAuth().$context;
  const mailed = await internalAdapter.findVerificationValue(`reset-password:${token}`);
  const id = mailed?.value ?? (await adminResetPerson(token));
  const user = id ? await internalAdapter.findUserById(id) : null;
  return user && { id: user.id, email: user.email };
}

const isHalfway = async (response: Response) =>
  ((await response.clone().json()) as { secondFactor?: unknown }).secondFactor === true;

/** For what only the owner of an account may do. Guesses are limited as at the sign-in page. */
export async function isCurrentPassword(userId: string, password: string): Promise<boolean> {
  if (!checkAuthThrottle("password", null, userId))
    throw new ConflictError(
      errorText("tooManyAttempts", "Too many attempts. Try again in a few minutes."),
    );
  const { internalAdapter, password: hasher } = await getAuth().$context;
  const account = await internalAdapter.findCredentialAccount(userId);
  return Boolean(account?.password && (await hasher.verify({ hash: account.password, password })));
}

/**
 * Exchanges a link that an administrator handed over for a token the library accepts. Every other
 * token, and a password the library is about to refuse, is passed on as it is.
 */
async function redeemableToken(token: string, newPassword: unknown): Promise<string | null> {
  if (!token || !isAcceptableLength(newPassword)) return token;
  const claimed = await claimAdminResetLink(token);
  if (claimed === "void") return null;
  if (!claimed) return token;
  const exchanged = randomBytes(32).toString("base64url");
  const { internalAdapter } = await getAuth().$context;
  await internalAdapter.createVerificationValue({
    value: claimed.userId,
    identifier: `reset-password:${exchanged}`,
    expiresAt: new Date(Date.now() + 60_000),
  });
  return exchanged;
}

/**
 * One answer for "not invited" and "already has an account", so sign-up does not tell a stranger
 * which addresses are in use.
 */
function signUpRefused(): Response {
  return Response.json(
    { code: "SIGN_UP_REFUSED", message: "An account could not be created with this email." },
    { status: 403 },
  );
}

export async function handleAuthRequest(request: Request): Promise<Response> {
  const env = process.env;
  const appOrigin = new URL(parseEnv(env).APP_URL).origin;
  const origin = request.headers.get("origin");
  if (request.method !== "GET" && request.method !== "HEAD" && origin && origin !== appOrigin) {
    return Response.json({ message: "Invalid request origin." }, { status: 403 });
  }
  await guardReservedDevAccount(env);

  // Never trust a caller-supplied value for the header the library reads the client IP from.
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  const trusted = isProxyTrusted(env);
  const clientIp = clientAddress(headers, env);
  if (clientIp) headers.set(CLIENT_IP_HEADER, clientIp);

  const path = new URL(request.url).pathname;
  const kind =
    request.method === "POST"
      ? CREDENTIAL_POSTS[path.replace(/^.*\/api\/auth/, "").replace(/\/+$/, "")]
      : undefined;
  if (request.method !== "GET" && request.method !== "HEAD") {
    const type = headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if ((kind && type !== "application/json") || (type && type !== "application/json")) {
      return Response.json({ message: "Unsupported content type." }, { status: 415 });
    }
  }

  if (kind) {
    const raw = await readBoundedBody(request, MAX_AUTH_BODY);
    if (raw === null) return Response.json({ message: "Request too large." }, { status: 413 });
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
      body = parsed as Record<string, unknown>;
    } catch {
      return Response.json({ message: "Invalid request body." }, { status: 400 });
    }
    if (typeof body.email === "string") body.email = body.email.trim().toLowerCase();
    const email = typeof body.email === "string" ? body.email : "";
    const signIn = kind === "sign-in";
    const signUp = kind === "sign-up";
    const devLogin = isDevLoginEnabled(env);
    if (kind === "reset-request") {
      if (!isPasswordResetAvailable(env))
        return Response.json(
          { code: "MAIL_NOT_AVAILABLE", message: "No mail can be sent." },
          { status: 503 },
        );
      // The link always opens our own page; a caller cannot name another one.
      body = { email: body.email };
    }
    if (signIn && devLogin && email === "admin") body.email = DEV_ADMIN_EMAIL;
    // Check the value the library will actually use, for both sign-in and sign-up.
    if (!devLogin && body.email === DEV_ADMIN_EMAIL) {
      if (signIn) return Response.json(INVALID_LOGIN, { status: 401 });
      return signUp ? signUpRefused() : Response.json({ status: true });
    }
    const session = kind === "password" ? await getSession(headers) : null;
    if (kind === "password" && !session)
      return Response.json({ code: "UNAUTHORIZED", message: "Unauthorized" }, { status: 401 });
    if (!checkAuthThrottle(kind, clientIp, session?.user.id ?? email)) {
      return Response.json(
        { code: "TOO_MANY_ATTEMPTS", message: "Too many attempts. Try again later." },
        { status: 429, headers: { "Retry-After": "60" } },
      );
    }
    if (signUp && !(await isSignUpAllowed(email, env))) return signUpRefused();
    if (signUp) {
      const rules = await invitedPasswordRules(email);
      const faults = rules ? passwordFaults(String(body.password ?? ""), rules) : [];
      if (faults.length) return passwordRefused(faults);
    }
    let passwordStored: (() => Promise<void>) | undefined;
    if (kind === "reset" || kind === "password") {
      const person = session?.user ?? (await personOfResetToken(String(body.token ?? "")));
      if (person && isAcceptableLength(body.newPassword)) {
        const { password } = await getAuth().$context;
        const checked = await checkNewPassword(person, body.newPassword, password.verify);
        // Before the link is used up: the person tries again with another password.
        if (checked.faults.length) return passwordRefused(checked.faults);
        passwordStored = checked.stored;
      }
      // Whoever else is signed in may be the reason for the change.
      if (kind === "password")
        body = {
          currentPassword: body.currentPassword,
          newPassword: body.newPassword,
          revokeOtherSessions: true,
        };
    }
    if (kind === "reset") {
      const token = await redeemableToken(
        typeof body.token === "string" ? body.token : "",
        body.newPassword,
      );
      if (token === null)
        return Response.json({ code: "INVALID_TOKEN", message: "Invalid token" }, { status: 400 });
      body = { token, newPassword: body.newPassword };
    }
    // Without its query: the library would also take a token from there, which nobody checked.
    request = new Request(request.url.replace(/[?#].*$/s, ""), {
      method: request.method,
      headers,
      body: JSON.stringify(body),
    });
    if (passwordStored) {
      const response = await getAuth().handler(request);
      if (response.ok) await passwordStored();
      return response;
    }
    if (signIn) {
      const response = await getAuth().handler(request);
      if (response.ok)
        await notePasswordStrength(String(body.email ?? ""), String(body.password ?? ""));
      // With a second step to come, the sign-in is noted when that one is over.
      const halfway = response.ok && (await isHalfway(response));
      if (!halfway && (response.ok || response.status === 401))
        // Not awaited: the answer must not take longer for an address that has an account.
        void recordLogin({
          user: { email: String(body.email ?? "") },
          outcome: response.ok ? "success" : "failed",
          ipAddress: clientIp,
          userAgent: headers.get("user-agent"),
        }).catch((error) => console.error("auth: the sign-in was not noted", error));
      return response;
    }
    if (signUp) {
      const response = await getAuth().handler(request);
      if (response.status !== 422) return response;
      const refusal = (await response.clone().json()) as { code?: unknown };
      return String(refusal.code).startsWith("USER_ALREADY_EXISTS") ? signUpRefused() : response;
    }
  } else if (trusted || headers.has(CLIENT_IP_HEADER) !== request.headers.has(CLIENT_IP_HEADER)) {
    // Built from its parts: the server's own request class cannot be copied by the constructor.
    const reads = request.method === "GET" || request.method === "HEAD";
    const body = reads ? undefined : await readBoundedBody(request, MAX_AUTH_BODY);
    if (body === null) return Response.json({ message: "Request too large." }, { status: 413 });
    request = new Request(request.url, {
      method: request.method,
      headers,
      ...(body ? { body } : {}),
    });
  }
  return getAuth().handler(request);
}

export async function getSession(headers: Headers): Promise<Session | null> {
  const result = await getAuth().api.getSession({ headers });
  if (!result) return null;
  if (await isSessionOver(result.session.id, result.user.id)) {
    await getDb().delete(schema.sessions).where(eq(schema.sessions.id, result.session.id));
    return null;
  }
  return {
    user: { id: result.user.id, email: result.user.email, name: result.user.name },
    sessionId: result.session.id,
    expiresAt: new Date(result.session.expiresAt),
  };
}

/**
 * Whose session this is; null once it has ended by any rule. For work that names a session
 * without its cookie.
 */
export async function sessionUser(sessionId: string): Promise<SessionUser | null> {
  const [user] = await getDb()
    .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.id, sessionId), gt(schema.sessions.expiresAt, new Date())));
  return user && !(await isSessionOver(sessionId, user.id)) ? user : null;
}

export async function requireUser(headers: Headers): Promise<SessionUser> {
  const session = await getSession(headers);
  if (!session) throw new UnauthenticatedError();
  return session.user;
}
