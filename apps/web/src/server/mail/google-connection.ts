import { randomUUID } from "node:crypto";
import type { OrgContext } from "@crm/core";
import { ForbiddenError, NotFoundError } from "@crm/core/errors";
import {
  createGmailConnector,
  createGmailHttpTransport,
  finishGoogleAuthorization,
  type GoogleAuthorizationResult,
  googleStateHash,
  readGmailConfig,
  revokeStoredGmailToken,
  startGoogleAuthorization,
} from "@crm/core/mail/gmail";
import {
  consumeGoogleAttempt,
  createPostgresCredentialStore,
  enableMailboxReceiving,
  enqueueMailboxReceiving,
  loadSecretBoxFromEnv,
  prepareMailboxReceiving,
  saveGoogleAttempt,
  withCurrentMailMember,
} from "@crm/core/mail/storage";
import { mailboxOwnerKey } from "@crm/core/mail/types";
import { appOrigin } from "@/lib/web-tabs";
import { receivingWorker } from "./receiving";
import { mailStates } from "./state";

export const GOOGLE_CALLBACK_PATH = "/api/mail/google/callback";
const COOKIE = "crm-google-mail-org";

function googleMailSecretBox() {
  try {
    return loadSecretBoxFromEnv();
  } catch {
    return null;
  }
}

export function googleMailConfig() {
  const secretBox = googleMailSecretBox();
  if (!secretBox) return null;
  try {
    return {
      config: readGmailConfig(process.env),
      secretBox,
      transport: createGmailHttpTransport(process.env),
    };
  } catch {
    return null;
  }
}

const redirectUri = () => new URL(GOOGLE_CALLBACK_PATH, appOrigin()).href;
const purpose = (sessionId: string, userId: string, stateHash: string) =>
  `google-mail-pkce:${sessionId}:${userId}:${stateHash}`;

export function googleOrgCookie(orgSlug: string) {
  const secure = appOrigin().startsWith("https:") ? "; Secure" : "";
  return `${COOKIE}=${encodeURIComponent(orgSlug)}; Path=${GOOGLE_CALLBACK_PATH}; HttpOnly; SameSite=Lax${secure}`;
}

export function googleCallbackOrg(headers: Headers) {
  // Slugs contain only URL-safe characters. The cookie only selects the tenant to look in.
  return new RegExp(`(?:^|;\\s*)${COOKIE}=([a-z0-9-]{1,100})(?:;|$)`).exec(
    headers.get("cookie") ?? "",
  )?.[1];
}

export async function beginGoogleConnection(
  ctx: OrgContext,
  session: { sessionId: string; user: { id: string; email: string } },
  receiveEnabled = false,
) {
  const options = googleMailConfig();
  if (!options || ctx.userId !== session.user.id || ctx.sandboxOf) return null;
  const { url, stateHash, verifier } = startGoogleAuthorization(
    options.config,
    process.env,
    redirectUri(),
    session.user.email,
  );
  const sealed = options.secretBox.seal(verifier, {
    organizationId: ctx.orgId,
    purpose: purpose(session.sessionId, ctx.userId, stateHash),
  });
  await saveGoogleAttempt(ctx, session.sessionId, stateHash, sealed, receiveEnabled);
  return url;
}

export type GoogleCallbackResult = GoogleAuthorizationResult | "invalid" | "denied" | "unavailable";

export async function completeGoogleConnection(
  ctx: OrgContext,
  sessionId: string,
  input: URLSearchParams,
): Promise<GoogleCallbackResult> {
  if (ctx.sandboxOf) return "unavailable";
  const state = input.get("state");
  if (input.getAll("state").length !== 1 || !state || !/^[A-Za-z0-9_-]{43}$/.test(state))
    return "invalid";
  const options = googleMailConfig();
  if (!options) return "unavailable";
  try {
    const stateHash = googleStateHash(state);
    const attempt = await consumeGoogleAttempt(ctx, sessionId, stateHash);
    if (!attempt) return "invalid";
    if (input.get("error") === "access_denied") return "denied";
    const code = input.get("code");
    if (!code || input.has("error")) return "failed";
    const verifier = options.secretBox.open(attempt.verifier, {
      organizationId: ctx.orgId,
      purpose: purpose(sessionId, ctx.userId, stateHash),
    });
    const { repository, queue } = await mailStates.open(ctx);
    const connector = createGmailConnector({
      ...options,
      credentials: createPostgresCredentialStore(ctx.orgId),
    });
    let scheduled = false;
    const result = await finishGoogleAuthorization({
      ...options,
      redirectUri: redirectUri(),
      code,
      verifier,
      save: (address, refreshToken) =>
        withCurrentMailMember(ctx, () =>
          repository.transaction(ctx.orgId, mailboxOwnerKey(ctx.userId), async () => {
            const [existing] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
            const id = existing?.id ?? randomUUID();
            const credentialRef = randomUUID();
            if (existing) {
              await prepareMailboxReceiving(ctx.orgId, id, address);
              await repository.connectMailbox(ctx.orgId, id, address, credentialRef);
            } else {
              await repository.createMailbox({
                organizationId: ctx.orgId,
                id,
                ownerUserId: ctx.userId,
                provider: "google",
                status: "connected",
                address,
                credentialRef,
                lastError: null,
                lastSyncAt: null,
              });
            }
            await connector.storeRefreshToken(
              { organizationId: ctx.orgId, id, credentialRef },
              refreshToken,
            );
            if (attempt.receiveEnabled) await enableMailboxReceiving(ctx.orgId, id, ctx.userId);
            scheduled = await enqueueMailboxReceiving(queue, ctx.orgId, id, ctx.userId, true);
          }),
        ),
    });
    if (result === "connected" && scheduled) receivingWorker.wake();
    return result;
  } catch {
    return "failed";
  }
}

export async function disconnectGoogleMailbox(ctx: OrgContext, id: string) {
  const { repository } = await mailStates.open(ctx);
  const credentials = createPostgresCredentialStore(ctx.orgId);
  const secretBox = googleMailSecretBox();
  const sealed = await repository.transaction(ctx.orgId, mailboxOwnerKey(ctx.userId), async () => {
    const mailbox = await repository.findMailbox(ctx.orgId, id);
    if (mailbox?.organizationId !== ctx.orgId) throw new NotFoundError();
    if (mailbox.ownerUserId !== ctx.userId) throw new ForbiddenError();
    const credentialRef = mailbox.credentialRef;
    const before = secretBox && credentialRef ? await credentials.get(credentialRef) : null;
    await repository.disconnectMailbox(ctx.orgId, id);
    return before;
  });
  if (secretBox && sealed)
    await revokeStoredGmailToken(
      { organizationId: ctx.orgId },
      sealed,
      secretBox,
      createGmailHttpTransport(process.env),
    );
}
