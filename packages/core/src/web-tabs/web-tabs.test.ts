import { describe, expect, it } from "vitest";
import { framingOf, type SiteAnswer, siteFraming } from "./framing";
import { filledAddress, frameSandbox, webAddress, webTabInputSchema } from "./model";

const ours = "https://crm.example.test";
const site = new URL("https://site.example.test/page");

describe("web tab addresses", () => {
  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "//site.test",
    "ftp://site.test",
    " https://site.test",
    "https://user:secret@site.test",
    "https://",
    "site.test",
  ])("refuses %s", (address) => expect(webAddress(address)).toBeNull());

  it("accepts http and https", () => {
    expect(webAddress("http://site.test/a")?.hostname).toBe("site.test");
    expect(webAddress("HTTPS://site.test")?.protocol).toBe("https:");
  });

  it("adds parameters behind the ones the address holds and before its anchor", () => {
    const parameters = [
      { name: "who", value: { kind: "merge" as const, value: "user.email" as const } },
      { name: "a b&c", value: { kind: "text" as const, text: "x&y=z#1" } },
    ];
    const values = { "user.email": "a+b@example.test" };
    const added = "who=a%2Bb%40example.test&a%20b%26c=x%26y%3Dz%231";
    expect(filledAddress({ url: "https://s.test/p", parameters }, values)).toBe(
      `https://s.test/p?${added}`,
    );
    expect(filledAddress({ url: "https://s.test/p?q=1#top", parameters }, values)).toBe(
      `https://s.test/p?q=1&${added}#top`,
    );
    expect(filledAddress({ url: "https://s.test/p?", parameters: [] }, values)).toBe(
      "https://s.test/p?",
    );
  });

  it("takes only values about the person and the organization", () => {
    const input = (value: string) => ({
      name: "Tab",
      url: "https://s.test",
      parameters: [{ name: "p", value: { kind: "merge", value } }],
      profileIds: [],
      folder: "root",
    });
    expect(webTabInputSchema.safeParse(input("user.name")).success).toBe(true);
    expect(webTabInputSchema.safeParse(input("user.password")).success).toBe(false);
    expect(webTabInputSchema.safeParse(input("record.Email")).success).toBe(false);
  });

  it("never lets a site move our page, and takes its origin on our own host", () => {
    const own = { origin: "http://127.0.0.1:3000" };
    expect(frameSandbox("http://127.0.0.1:3000/crm", own)).toBeNull();
    expect(frameSandbox("http://127.0.0.1:9000/", own)).not.toContain("allow-same-origin");
    const other = frameSandbox("https://site.test/", own);
    expect(other).toContain("allow-same-origin");
    expect(other).not.toContain("allow-top-navigation");
    expect(other).not.toContain("allow-modals");
  });
});

describe("sites that refuse to be shown", () => {
  it.each([
    [{}, "allowed"],
    [{ "x-frame-options": "DENY" }, "refused"],
    [{ "x-frame-options": "SAMEORIGIN" }, "refused"],
    [{ "x-frame-options": "ALLOWALL" }, "allowed"],
    [{ "content-security-policy": "default-src 'self'" }, "allowed"],
    [{ "content-security-policy": "default-src 'self'; frame-ancestors 'none'" }, "refused"],
    [{ "content-security-policy": "frame-ancestors 'self'" }, "refused"],
    [{ "content-security-policy": "frame-ancestors 'self' https://*.example.test" }, "allowed"],
    [{ "content-security-policy": "frame-ancestors https://other.test" }, "refused"],
    [{ "content-security-policy": "frame-ancestors *", "x-frame-options": "DENY" }, "allowed"],
    [{ "content-security-policy": "frame-ancestors *, frame-ancestors 'none'" }, "refused"],
  ] as const)("%o is %s", (headers, answer) => {
    expect(framingOf(headers, site, ours)).toBe(answer);
  });

  const answers = (map: Record<string, SiteAnswer | null>) => (url: URL) => {
    const found = map[url.href];
    return found === undefined ? Promise.reject(new Error("no answer")) : Promise.resolve(found);
  };

  it("follows redirects to the page that is shown", async () => {
    const read = answers({
      "https://a.test/": { status: 302, headers: { location: "/login" } },
      "https://a.test/login": { status: 200, headers: { "x-frame-options": "deny" } },
    });
    expect(await siteFraming("https://a.test/", ours, read)).toBe("refused");
  });

  it("knows nothing of a site it may not ask, that is silent or that redirects forever", async () => {
    const loop = { status: 302, headers: { location: "https://loop.test/" } };
    const file = { status: 302, headers: { location: "file:///etc/passwd" } };
    const read = answers({
      "https://inside.test/": null,
      "https://loop.test/": loop,
      "https://file.test/": file,
    });
    for (const address of ["inside", "silent", "loop", "file"])
      expect(await siteFraming(`https://${address}.test/`, ours, read)).toBe("unknown");
  });

  it("does not ask our own network", async () => {
    for (const address of ["http://127.0.0.1:1/", "http://[::1]:1/", "http://169.254.169.254/"])
      expect(await siteFraming(address, ours)).toBe("unknown");
  });
});

it("stores a component as the sole source with fixed arguments", () => {
  const source = {
    name: "Page",
    url: "",
    parameters: [],
    folder: "root",
    profileIds: [],
    componentId: crypto.randomUUID(),
    componentArguments: { count: { kind: "text", text: "5" } },
  };
  expect(webTabInputSchema.parse(source)).toMatchObject(source);
  expect(webTabInputSchema.safeParse({ ...source, widgetId: crypto.randomUUID() }).success).toBe(
    false,
  );
  expect(
    webTabInputSchema.safeParse({
      ...source,
      componentArguments: { count: { kind: "field", field: "Company" } },
    }).success,
  ).toBe(false);
});
