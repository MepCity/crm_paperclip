import { eq, schema } from "@crm/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../database";
import { createTestUser } from "../testing";
import { getSession, handleAuthRequest } from "./index";
import {
  isPasswordResetAvailable,
  type PasswordResetMail,
  setPasswordResetMailer,
} from "./password-reset";
import { resetAuthThrottleForTests } from "./throttle";

const sent: PasswordResetMail[] = [];

beforeEach(() => {
  sent.length = 0;
  resetAuthThrottleForTests();
  setPasswordResetMailer(async (mail) => {
    sent.push(mail);
  });
});
afterEach(() => {
  setPasswordResetMailer(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function post(path: string, input: object) {
  return handleAuthRequest(
    new Request(`${process.env.APP_URL}/api/auth/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}
async function requestToken(email: string): Promise<string> {
  const before = sent.length;
  expect((await post("request-password-reset", { email })).status).toBe(200);
  await vi.waitFor(() => expect(sent.length).toBe(before + 1));
  return /\/reset-password#t=(\S+)/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
}

describe("password reset", () => {
  it("answers the same for a known and an unknown address and mails only the known one", async () => {
    const { user } = await createTestUser();
    const known = await post("request-password-reset", { email: user.email.toUpperCase() });
    const unknown = await post("request-password-reset", {
      email: `nobody-${crypto.randomUUID()}@example.test`,
    });
    expect([known.status, unknown.status]).toEqual([200, 200]);
    expect(await known.text()).toBe(await unknown.text());
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.to).toBe(user.email);
  });

  it("always links to our own page and stores no readable token", async () => {
    const { user } = await createTestUser();
    await post("request-password-reset", {
      email: user.email,
      redirectTo: "https://evil.example.test/",
    });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const origin = new URL(process.env.APP_URL ?? "").origin;
    expect(sent[0]?.text).toContain(`${origin}/reset-password#t=`);
    expect(sent[0]?.text).not.toContain("evil");
    const token = /#t=(\S+)/.exec(sent[0]?.text ?? "")?.[1] ?? "";
    const rows = await getDb()
      .select()
      .from(schema.verifications)
      .where(eq(schema.verifications.value, user.id));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("writes the mail in the language of the account", async () => {
    const { user } = await createTestUser();
    await getDb()
      .update(schema.users)
      .set({ uiLanguage: "tr" })
      .where(eq(schema.users.id, user.id));
    await requestToken(user.email);
    expect(sent[0]?.subject).toBe("Arslanlı CRM parolanızı sıfırlayın");
  });

  it("changes the password once, signs every session out and voids the other links", async () => {
    const { user, headers } = await createTestUser({ password: "old-password-1" });
    const first = await requestToken(user.email);
    const second = await requestToken(user.email);
    expect(first).not.toBe(second);

    const done = await post("reset-password", { token: second, newPassword: "new-password-1" });
    expect(done.status).toBe(200);
    expect(await getSession(headers)).toBeNull();
    const signIn = (password: string) => post("sign-in/email", { email: user.email, password });
    expect((await signIn("old-password-1")).status).toBe(401);
    expect((await signIn("new-password-1")).status).toBe(200);

    for (const token of [second, first]) {
      const again = await post("reset-password", { token, newPassword: "another-password-1" });
      expect(again.status).toBe(400);
      expect(await again.json()).toMatchObject({ code: "INVALID_TOKEN" });
    }
  });

  it("refuses an expired link", async () => {
    const { user } = await createTestUser();
    const token = await requestToken(user.email);
    await getDb()
      .update(schema.verifications)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.verifications.value, user.id));
    const response = await post("reset-password", { token, newPassword: "new-password-1" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_TOKEN" });
  });

  it("limits requests per address, known or not", async () => {
    const email = `nobody-${crypto.randomUUID()}@example.test`;
    const statuses: number[] = [];
    for (let i = 0; i < 13; i++)
      statuses.push((await post("request-password-reset", { email })).status);
    expect(statuses.slice(0, 12).every((status) => status === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it("prints the link only on a local development server and refuses when no mail can go out", async () => {
    const { user } = await createTestUser();
    setPasswordResetMailer(null);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    vi.stubEnv("NODE_ENV", "development");
    expect(isPasswordResetAvailable()).toBe(true);
    expect((await post("request-password-reset", { email: user.email })).status).toBe(200);
    await vi.waitFor(() => expect(info).toHaveBeenCalledTimes(1));
    expect(String(info.mock.calls[0]?.[0])).toContain("/reset-password#t=");

    info.mockClear();
    vi.stubEnv("NODE_ENV", "production");
    expect(isPasswordResetAvailable()).toBe(false);
    const refused = await post("request-password-reset", { email: user.email });
    expect(refused.status).toBe(503);
    expect(await refused.json()).toMatchObject({ code: "MAIL_NOT_AVAILABLE" });
    expect(info).not.toHaveBeenCalled();
  });
});
