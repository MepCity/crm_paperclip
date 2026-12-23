import { beforeEach, expect, it, vi } from "vitest";

const request = vi.hoisted(() => ({
  accept: "en-US",
  cookie: undefined as string | undefined,
  session: null as unknown,
  set: vi.fn(),
}));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      "accept-language": request.accept,
      cookie: `a=1; ${request.cookie ? `crm_language=${request.cookie}; ` : ""}not_crm_language=tr`,
    }),
  cookies: async () => ({ set: request.set }),
}));
vi.mock("@/lib/session", () => ({ getSession: async () => request.session }));
vi.mock("@/i18n/request", () => ({ requestLanguage: async () => "en" }));

import { chooseLanguageAction } from "@/components/auth/language-action";
import { pageLanguage } from "./page-language";

beforeEach(() => {
  Object.assign(request, { accept: "en-US", cookie: undefined, session: null });
  request.set.mockReset();
  vi.stubEnv("DATABASE_URL", "postgres://a@127.0.0.1/b");
  vi.stubEnv("APP_SECRET", "x".repeat(32));
});

it("follows the choice, then the browser; a signed-in user has a saved language", async () => {
  expect(await pageLanguage()).toBe("en");
  request.accept = "tr-TR";
  expect(await pageLanguage()).toBe("tr");
  request.cookie = "en";
  expect(await pageLanguage()).toBe("en");
  request.cookie = "tr";
  request.accept = "en";
  expect(await pageLanguage()).toBe("tr");
  request.cookie = "xx";
  expect(await pageLanguage()).toBe("en");
  request.cookie = "tr";
  request.session = { user: {} };
  expect(await pageLanguage()).toBe("en");
});

it("keeps the choice for a year and ignores anything but the two languages", async () => {
  const choose = (value: string) => {
    const data = new FormData();
    data.set("language", value);
    return chooseLanguageAction(data);
  };
  await choose("de");
  expect(request.set).not.toHaveBeenCalled();
  vi.stubEnv("APP_URL", "https://crm.example.test");
  await choose("tr");
  expect(request.set).toHaveBeenCalledWith(
    "crm_language",
    "tr",
    expect.objectContaining({ maxAge: 31_536_000, sameSite: "lax", secure: true, path: "/" }),
  );
});
