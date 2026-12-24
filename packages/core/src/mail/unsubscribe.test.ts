import { describe, expect, it } from "vitest";
import { sanitizeEmailHtml } from "./email-html";
import { hasUnsubscribeLink, mergeHtml, unsubscribeToken } from "./merge";
import { composeMime } from "./mime";
import { createUnsubscribeToken, readUnsubscribeToken, withUnsubscribeLinks } from "./unsubscribe";
import { isPageAddress } from "./unsubscribe-links";

const orgId = "0199a000-0000-7000-8000-0000000000aa";
const linkId = "0199a000-0000-7000-8000-0000000000bb";
const link = (id: string | null) =>
  `<p>Hi <a href="${unsubscribeToken(id)}">Leave <b>us</b></a></p>`;
const tokenIn = (text: string) => /\/unsubscribe\/([A-Za-z0-9_-]+)/.exec(text)?.[1];

describe("unsubscribe token", () => {
  it("opens to what was sealed, differs each time and says nothing by itself", () => {
    const target = { orgId, linkId, address: "Ada@Example.test " };
    const [one, two] = [createUnsubscribeToken(target), createUnsubscribeToken(target)];
    expect(one).not.toBe(two);
    expect(readUnsubscribeToken(one)).toEqual({ orgId, linkId, address: "ada@example.test" });
    expect(Buffer.from(one, "base64url").toString("latin1")).not.toContain("ada@");
  });

  it("refuses anything that was changed", () => {
    const token = createUnsubscribeToken({ orgId, linkId: null, address: "ada@example.test" });
    const bytes = Buffer.from(token, "base64url");
    for (let at = 0; at < bytes.length; at += 1) {
      const changed = Buffer.from(bytes);
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(readUnsubscribeToken(changed.toString("base64url"))).toBeNull();
    }
    for (const bad of [undefined, 7, "", "a.b", "A".repeat(5000)])
      expect(readUnsubscribeToken(bad)).toBeNull();
  });
});

describe("unsubscribe links of a message", () => {
  it("survive cleaning and merging as written", () => {
    const html = sanitizeEmailHtml(link(linkId));
    expect(hasUnsubscribeLink(html)).toBe(true);
    const merged = mergeHtml(html, (source) => (source === "Unsubscribe" ? undefined : ""));
    expect(hasUnsubscribeLink(merged)).toBe(true);
    expect(hasUnsubscribeLink("<p>Unsubscribe</p>")).toBe(false);
  });

  it("get the address of the recipient, also in the text version and for one click", () => {
    const { content, url } = withUnsubscribeLinks(orgId, [{ address: "ada@example.test" }], {
      html: link(linkId),
      text: "Hi Leave us",
    });
    expect(readUnsubscribeToken(tokenIn(content.html))).toEqual({
      orgId,
      linkId,
      address: "ada@example.test",
    });
    expect(content.text).toBe(`Hi Leave us\n\nLeave us\n${url}`);
    expect(content.html).toContain(`href="${url}"`);
  });

  it("leaves the links out of a message for several people, and changes none without a link", () => {
    const people = [{ address: "ada@example.test" }, { address: "bob@example.test" }];
    const content = { html: `${link(null)}${link(linkId)}`, text: `Hi Leave us` };
    expect(withUnsubscribeLinks(orgId, people, content)).toEqual({
      content: { html: "<p>Hi </p><p>Hi </p>", text: "Hi" },
    });
    expect(withUnsubscribeLinks(orgId, people, { text: unsubscribeToken(null) })).toEqual({
      content: { text: "" },
    });
    // One person who is named twice is still one person.
    const twice = [{ address: "ada@example.test" }, { address: "Ada@Example.test" }];
    expect(withUnsubscribeLinks(orgId, twice, content).url).toContain("/unsubscribe/");
    const plain = { html: "<p>x</p>", text: "x" };
    expect(withUnsubscribeLinks(orgId, people.slice(0, 1), plain)).toEqual({ content: plain });
  });
});

it("writes the headers of a message a mail program can unsubscribe from", () => {
  const mime = (unsubscribeUrl?: string) =>
    composeMime({
      from: { address: "a@example.test" },
      to: [{ address: "b@example.test" }],
      subject: "x",
      text: "x",
      unsubscribeUrl,
    });
  expect(mime("https://crm.example.test/unsubscribe/abc")).toContain(
    "\r\nList-Unsubscribe: <https://crm.example.test/unsubscribe/abc>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n",
  );
  // One click is only defined for https.
  expect(mime("http://127.0.0.1:3000/unsubscribe/abc")).not.toContain("One-Click");
  expect(mime()).not.toContain("List-Unsubscribe");
  expect(() => mime("https://x.test/\r\nBcc: c@example.test")).toThrow();
});

it("accepts only pages of the web as addresses", () => {
  for (const good of ["https://example.com/bye?a=1", "http://localhost:3000/x"])
    expect(isPageAddress(good)).toBe(true);
  for (const bad of ["", "ftp://example.com", "https://", "data:text/html,x", "https://intranet"])
    expect(isPageAddress(bad)).toBe(false);
});
