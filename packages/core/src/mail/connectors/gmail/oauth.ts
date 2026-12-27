import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { mailboxAddressSchema } from "../../types";
import {
  GMAIL_READ_SCOPE,
  GMAIL_SEND_SCOPE,
  type GmailConfig,
  gmailEndpoint,
  gmailEndpoints,
  type HttpTransport,
} from "./transport";

const sha256 = (value: string) => createHash("sha256").update(value);
export const googleStateHash = (state: string) => sha256(state).digest("hex");
export const GOOGLE_OAUTH_TTL_SECONDS = 600;

export function startGoogleAuthorization(
  config: GmailConfig,
  env: Record<string, string | undefined>,
  redirectUri: string,
  email: string,
) {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(gmailEndpoint(gmailEndpoints.authorization, env));
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: config.scopes.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
    code_challenge: sha256(verifier).digest("base64url"),
    code_challenge_method: "S256",
    login_hint: email,
  }).toString();
  return { url: url.href, stateHash: googleStateHash(state), verifier };
}

function oauthForm(transport: HttpTransport, url: string, fields: Record<string, string>) {
  return transport({
    method: "POST",
    url,
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

export async function revokeGoogleToken(transport: HttpTransport, token: string) {
  try {
    await oauthForm(transport, gmailEndpoints.revoke, { token });
  } catch {
    // Revocation is best effort. Provider details stay inside the transport.
  }
}

const tokens = z.object({
  refresh_token: z.string().min(1).optional(),
  access_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});

export type GoogleAuthorizationResult =
  | "connected"
  | "missing_send"
  | "missing_read"
  | "missing_both"
  | "missing_refresh"
  | "failed";

export async function finishGoogleAuthorization(options: {
  config: GmailConfig;
  transport: HttpTransport;
  redirectUri: string;
  code: string;
  verifier: string;
  save(address: string, refreshToken: string): Promise<void>;
}): Promise<GoogleAuthorizationResult> {
  const { transport, config, code, verifier, redirectUri, save } = options;
  let revoke: string | undefined;
  try {
    const response = await oauthForm(transport, gmailEndpoints.token, {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
    });
    if (response.status !== 200) return "failed";
    const grant = tokens.parse(JSON.parse(response.body));
    revoke = grant.refresh_token ?? grant.access_token;
    if (!grant.refresh_token) return "missing_refresh";
    const granted = new Set(grant.scope?.split(/\s+/));
    if (!granted.has(GMAIL_SEND_SCOPE))
      return granted.has(GMAIL_READ_SCOPE) ? "missing_send" : "missing_both";
    if (!granted.has(GMAIL_READ_SCOPE)) return "missing_read";
    if (!grant.access_token) return "failed";
    const profile = await transport({
      method: "GET",
      url: `${gmailEndpoints.api}/profile`,
      headers: { authorization: `Bearer ${grant.access_token}` },
    });
    if (profile.status !== 200) return "failed";
    const address = mailboxAddressSchema.parse(JSON.parse(profile.body)?.emailAddress);
    await save(address, grant.refresh_token);
    revoke = undefined;
    return "connected";
  } catch {
    return "failed";
  } finally {
    if (revoke) await revokeGoogleToken(transport, revoke);
  }
}
