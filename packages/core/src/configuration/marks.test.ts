import { describe, expect, it } from "vitest";
import { hasMark, marked, secretsBehind, unmarked } from "./marks";

const SALT = "salt";
const webhook = {
  kind: "webhook",
  url: "https://user:pass@hooks.example.com/T0/key-in-path?x=1",
  parameters: [{ name: "team", value: "held" }],
};

describe("marks in place of secrets", () => {
  it("leaves only the host of a webhook", () => {
    const safe = JSON.stringify(marked(webhook, SALT));
    expect(safe).toContain("https://hooks.example.com/hidden-value-");
    for (const secret of ["user", "pass", "key-in-path", "held"])
      expect(safe).not.toContain(secret);
  });

  it("replaces parameters that sound like a secret, and no merge field", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a merge field of the application
    const url = "https://a.example/page?apiKey=abc&lang=tr&token=${Leads.Email}";
    const safe = marked({ url }, SALT).url as string;
    expect(safe).toMatch(/apiKey=hidden-value-[0-9a-f]{32}&lang=tr/);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a merge field of the application
    expect(safe).toContain("token=${Leads.Email}");
    // Nor does writing the name in another way hide it.
    expect(marked({ url: "https://a.example/?api%5Fkey=abc" }, SALT).url).not.toContain("abc");
    expect(marked({ url: "https://a.example/?%74oken=abc&x%=1" }, SALT).url).not.toContain("abc");
    expect(marked({ name: "access_token", value: "abc" }, SALT).value).toMatch(/^hidden-value-/);
    expect(marked({ name: "Monkey", value: "abc" }, SALT).value).toBe("abc");
    const fnArg = marked(
      { name: "api_key", from: { kind: "value", value: "secret-val" } },
      SALT,
    ) as { from: { value: string } };
    expect(fnArg.from.value).toMatch(/^hidden-value-/);
  });

  it("replaces the key of a function's address, and those in the links of an e-mail", () => {
    const url = "https://a.example/run?code=abc&country_code=90";
    expect(marked({ url }, SALT).url).toMatch(/code=hidden-value-[0-9a-f]{32}&country_code=90$/);
    const links =
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a merge field of the application
      '<a href="https://a.example/x?a=1&amp;token=abc">x</a> token=${Leads.Email} ?token=no';
    const row = { body_html: links };
    const safe = marked({ row }, SALT);
    expect(safe.row.body_html).toMatch(/a=1&amp;token=hidden-value-[0-9a-f]{32}">x</);
    expect(safe.row.body_html).toContain("?token=no");
    expect(unmarked(safe, secretsBehind([{ row }], SALT))).toEqual({ row });
    // The code of a function stays as it was written.
    expect(marked({ code: links }, SALT).code).toBe(links);
  });

  it("stays the same for the same secret and salt only", () => {
    expect(marked(webhook, SALT)).toEqual(marked(webhook, SALT));
    expect(marked(webhook, SALT)).not.toEqual(marked(webhook, "other"));
    const once = marked(webhook, SALT);
    expect(marked(once, "other")).toEqual(once);
  });

  it("puts back what the item held itself, and nothing else", () => {
    const safe = marked(webhook, SALT);
    expect(unmarked(safe, secretsBehind([webhook], SALT))).toEqual(webhook);
    expect(hasMark(unmarked(safe, new Map()))).toBe(true);
    // A mark that was moved into another text gives away no address.
    const mark = /hidden-value-[0-9a-f]{32}/.exec(JSON.stringify(safe.url))?.[0] ?? "";
    const known = secretsBehind([webhook], SALT);
    expect(unmarked({ note: `see ${mark}` }, known).note).toBe(`see ${mark}`);
  });
});
