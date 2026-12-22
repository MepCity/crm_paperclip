import { expect, it } from "vitest";
import { mergeHtml, mergeLine, mergeToken } from "./merge";

const values = (module: string, field: string) =>
  module !== "Leads"
    ? undefined
    : ({ Last_Name: `<img src=x onerror="a()"> & O'Neil`, Notes: "a\r\nb", Price: "$& $1" }[
        field
      ] ?? "");

it("fills the body with escaped values", () => {
  expect(mergeToken("Leads", "Last_Name")).toBe("$" + "{Leads.Last_Name}");
  expect(mergeHtml(`<p>${mergeToken("Leads", "Last_Name")}</p>`, values)).toBe(
    "<p>&lt;img src=x onerror=&quot;a()&quot;&gt; &amp; O&#39;Neil</p>",
  );
  expect(mergeHtml(mergeToken("Leads", "Notes"), values)).toBe("a<br>b");
  expect(mergeHtml(mergeToken("Leads", "Price"), values)).toBe("$&amp; $1");
});

it("empties an unknown field and keeps one that has no source", () => {
  expect(mergeHtml(`[${mergeToken("Leads", "Nope")}]`, values)).toBe("[]");
  expect(mergeHtml(mergeToken("Deals", "Stage"), values)).toBe(mergeToken("Deals", "Stage"));
});

it("keeps a subject on one line and leaves it unescaped", () => {
  expect(mergeLine(`Re: ${mergeToken("Leads", "Notes")}`, values)).toBe("Re: a b");
  expect(mergeLine(mergeToken("Leads", "Last_Name"), values)).toContain("<img");
});
