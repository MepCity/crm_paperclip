import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { mailServerLimit } from "../../sending";
import {
  createGmailHttpTransport,
  finishGoogleAuthorization,
  GMAIL_READ_SCOPE,
  GMAIL_SEND_SCOPE,
  gmailEndpoint,
  gmailEndpoints,
  googleStateHash,
  type HttpRequest,
  readGmailConfig,
  startGoogleAuthorization,
} from "./index";

const env = { GMAIL_OAUTH_CLIENT_ID: "client", GMAIL_OAUTH_CLIENT_SECRET: "client-secret" };
const redirectUri = "https://crm.example.test/api/mail/google/callback";
const config = readGmailConfig(env);
const grants = {
  access_token: "access-value",
  refresh_token: "refresh-value",
  scope: config.scopes.join(" "),
};

it("builds an offline PKCE request with both default scopes and the login hint", () => {
  const pending = startGoogleAuthorization(config, env, redirectUri, "login@example.test");
  const url = new URL(pending.url);
  expect(url.origin + url.pathname).toBe(gmailEndpoints.authorization);
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    response_type: "code",
    client_id: "client",
    redirect_uri: redirectUri,
    scope: `${GMAIL_SEND_SCOPE} ${GMAIL_READ_SCOPE}`,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(pending.verifier).digest("base64url"),
    login_hint: "login@example.test",
  });
  const state = url.searchParams.get("state") ?? "";
  expect(Buffer.from(state, "base64url")).toHaveLength(32);
  expect(googleStateHash(state)).toBe(pending.stateHash);
  expect(startGoogleAuthorization(config, env, redirectUri, "").stateHash).not.toBe(
    pending.stateHash,
  );
  expect(url.href).not.toContain(pending.verifier);
  expect(url.href).not.toContain(env.GMAIL_OAUTH_CLIENT_SECRET);
});

function exchange(grant = grants, save = vi.fn(async (_address: string, _refresh: string) => {})) {
  const transport = vi.fn(async (request: HttpRequest) => ({
    status: 200,
    headers: {},
    body: JSON.stringify(
      request.url === gmailEndpoints.token ? grant : { emailAddress: " mail@example.test " },
    ),
  }));
  const result = finishGoogleAuthorization({
    config,
    transport,
    redirectUri,
    code: "auth-code",
    verifier: "private-verifier",
    save,
  });
  return { transport, result, save };
}

it("exchanges the code and saves the provider's trimmed address", async () => {
  const { transport, result, save } = exchange();
  expect(await result).toBe("connected");
  expect(save).toHaveBeenCalledWith("mail@example.test", grants.refresh_token);
  expect(transport.mock.calls.map(([request]) => request.url)).toEqual([
    gmailEndpoints.token,
    `${gmailEndpoints.api}/profile`,
  ]);
  expect(Object.fromEntries(new URLSearchParams(transport.mock.calls[0]?.[0].body))).toMatchObject({
    grant_type: "authorization_code",
    code: "auth-code",
    code_verifier: "private-verifier",
    redirect_uri: redirectUri,
  });
});

it.each([
  ["missing_read", { scope: GMAIL_SEND_SCOPE }, grants.refresh_token],
  ["missing_send", { scope: GMAIL_READ_SCOPE }, grants.refresh_token],
  ["missing_both", { scope: "" }, grants.refresh_token],
  ["missing_refresh", { refresh_token: undefined }, grants.access_token],
] as const)("abandons and revokes a grant with %s", async (status, change, revoked) => {
  const { transport, result, save } = exchange({ ...grants, ...change } as typeof grants);
  expect(await result).toBe(status);
  expect(save).not.toHaveBeenCalled();
  expect(transport.mock.calls.map(([request]) => request.url)).toEqual([
    gmailEndpoints.token,
    gmailEndpoints.revoke,
  ]);
  expect(new URLSearchParams(transport.mock.calls[1]?.[0].body).get("token")).toBe(revoked);
});

it("revokes a grant when storing it fails and emits no exception or provider details", async () => {
  const log = vi.spyOn(console, "error");
  try {
    const { transport, result } = exchange(
      grants,
      vi.fn(async () => {
        throw new Error("access-value refresh-value private-verifier auth-code");
      }),
    );
    expect(await result).toBe("failed");
    expect(transport.mock.lastCall?.[0]).toMatchObject({
      url: gmailEndpoints.revoke,
      body: "token=refresh-value",
    });
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

it.each(["invalid", "http://localhost.example.test:8081", "http://other@localhost:8081"])(
  "asks nobody while the fake outside production is named wrongly: %s",
  async (GMAIL_TEST_ORIGIN) => {
    const environment = { NODE_ENV: "development", GMAIL_TEST_ORIGIN };
    const fake = vi.fn<typeof fetch>(async () => Response.json({ id: "message" }));
    const transport = createGmailHttpTransport(environment, fake);
    const url = `${gmailEndpoints.api}/messages/send`;
    await expect(transport({ url, method: "POST", headers: {} })).rejects.toThrow();
    expect(fake).not.toHaveBeenCalled();
    // The check before it reads the same variable the same way.
    expect(mailServerLimit(environment)).toBe("");
    expect(mailServerLimit({ ...environment, MAIL_TEST_RECIPIENT: "test@example.test" })).toBe("");
  },
);
it("limits a server to its test address, and outside production to nobody", () => {
  expect(mailServerLimit({ NODE_ENV: "development" })).toBe("");
  const fake = { GMAIL_TEST_ORIGIN: "http://localhost:8081" };
  expect(mailServerLimit({ NODE_ENV: "development", ...fake })).toBeNull();
  expect(mailServerLimit({ NODE_ENV: "production" })).toBeNull();
  const one = { MAIL_TEST_RECIPIENT: "test@example.test" };
  expect(mailServerLimit({ NODE_ENV: "production", ...one })).toBe(one.MAIL_TEST_RECIPIENT);
});
it.each([
  ["development", "http://localhost:8081", "http://localhost:8081"],
  ["test", "http://127.0.0.1:8081/path", "http://127.0.0.1:8081"],
  ["production", "http://localhost:8081", null],
  ["test", "", null],
] as const)(
  "controls endpoint overrides in %s with %s",
  async (NODE_ENV, GMAIL_TEST_ORIGIN, expected) => {
    const environment = { NODE_ENV, GMAIL_TEST_ORIGIN };
    const fake = vi.fn<typeof fetch>(async () => Response.json({ id: "message" }));
    const transport = createGmailHttpTransport(environment, fake);
    for (const { url, method } of [
      { url: gmailEndpoints.token, method: "POST" },
      { url: gmailEndpoints.revoke, method: "POST" },
      { url: `${gmailEndpoints.api}/messages/send`, method: "POST" },
    ] as const) {
      await transport({ url, method, headers: {} });
      expect(fake.mock.lastCall?.[0]).toBe(
        expected ? new URL(new URL(url).pathname, expected).href : url,
      );
    }
    expect(gmailEndpoint(gmailEndpoints.authorization, environment)).toBe(
      expected ? `${expected}/o/oauth2/v2/auth` : gmailEndpoints.authorization,
    );
  },
);

it("refuses outside hosts and bounds the response without retrying or exposing errors", async () => {
  const fake = vi.fn<typeof fetch>(async () => new Response(new Uint8Array(1024 * 1024 + 1)));
  const transport = createGmailHttpTransport({}, fake);
  const request = { method: "POST", headers: {} } as const;
  for (const url of [
    "http://gmail.googleapis.com/messages/send",
    "https://gmail.googleapis.com.example.test/",
  ]) {
    await expect(transport({ ...request, url })).rejects.toThrow("Google mail transport failed.");
  }
  expect(fake).not.toHaveBeenCalled();
  const caller = new AbortController();
  await expect(
    transport({ ...request, url: gmailEndpoints.token, signal: caller.signal }),
  ).rejects.toThrow("Google mail transport failed.");
  expect(fake).toHaveBeenCalledTimes(1);
  expect(fake.mock.lastCall?.[1]).toMatchObject({ redirect: "error", cache: "no-store" });
  const joined = fake.mock.lastCall?.[1]?.signal;
  caller.abort();
  expect(joined?.aborted).toBe(true);
});
