// biome-ignore-all lint/suspicious/noTemplateCurlyInString: addresses name their fields like this
import { describe, expect, it } from "vitest";
import {
  type AddressEncoding,
  addressFields,
  addressProblem,
  buildAddress,
  tidyAddress,
} from "./address";
import { addressEncoder } from "./encode";

const build = (
  template: string,
  values: Record<string, string | string[]> = {},
  encoding: AddressEncoding = "UTF-8",
) => {
  const built = buildAddress(
    template,
    ({ field }) => [values[field] ?? ""].flat(),
    addressEncoder(encoding),
  );
  return built.address ?? built.problem;
};

describe("addresses with fields", () => {
  it("accepts only web, mail and phone addresses", () => {
    for (const good of [
      "https://example.com",
      "HTTP://example.com/a?b=c#d",
      "mailto:${Leads.Email}?subject=Hi",
      "tel:${Leads.Phone}",
      "${Leads.Website}",
      "${Leads.Website}/about?x=${Leads.City}",
      "https://${Leads.Website}/about",
      "https://${Leads.Company}.example.com/",
    ])
      expect([good, addressProblem(good)]).toEqual([good, null]);
    for (const bad of [
      "javascript:alert(1)",
      "JavaScript:alert(${Leads.City})",
      "data:text/html,x",
      "file:///etc/passwd",
      "//example.com",
      "/crm/other",
      "java${Leads.City}",
      "http${Leads.City}",
      "https:example.com",
      "https:\\\\example.com",
      "",
    ])
      expect([bad, addressProblem(bad)]).not.toEqual([bad, null]);
  });

  it("does not let a value finish the name of the website", () => {
    for (const bad of [
      "https://example.com${Leads.City}",
      "https://example.com:${Leads.City}/",
      "https://${Leads.Company}${Leads.City}/",
      "https://me@${Leads.Company}.example.com/",
      "${Leads.Website}${Leads.City}",
      "${Leads.Website}.example.com",
    ])
      expect([bad, addressProblem(bad)]).toEqual([bad, "Host"]);
    const own = "https://${Leads.Company}.example.com/";
    expect(build(own, { Company: "acme" })).toBe("https://acme.example.com/");
    for (const value of ["evil.org/", "evil.org#", "a@evil.org", "evil.org\\", "-", "a b"])
      expect([value, build(own, { Company: value })]).toEqual([value, "Value"]);
  });

  it("completes a bare domain and drops line breaks", () => {
    expect(tidyAddress(" www.example.com/a?q=\n${Leads.City} ")).toBe(
      "https://www.example.com/a?q=${Leads.City}",
    );
    expect(tidyAddress("java\nscript:alert(1)")).toBe("javascript:alert(1)");
    expect(addressFields("${Leads.City}/${Leads.State}")).toEqual([
      { module: "Leads", field: "City" },
      { module: "Leads", field: "State" },
    ]);
  });

  it("encodes a value for its place", () => {
    const evil = "a&b=c#d?e/f g+%";
    const encoded = "a%26b%3Dc%23d%3Fe%2Ff%20g%2B%25";
    expect(build("https://x.org/p/${L.V}?q=${L.V}#${L.V}", { V: evil })).toBe(
      `https://x.org/p/${encoded}?q=${encoded}#${encoded}`,
    );
    expect(build("https://x.org/a/${L.V}/b", { V: ".." })).toBe("https://x.org/a//b");
    expect(build("https://x.org/${L.V}", { V: "${L.W}", W: "no" })).toBe(
      "https://x.org/%24%7BL.W%7D",
    );
    expect(
      build("mailto:${L.V}?subject=${L.S}", { V: "a@b.org?bcc=c@d.org", S: "x\r\nBcc: y" }),
    ).toBe("mailto:a@b.org%3Fbcc%3Dc@d.org?subject=x%0D%0ABcc%3A%20y");
    expect(build("tel:${L.V}", { V: "+90 (212) 555-10 20" })).toBe("tel:+902125551020");
    expect(build("https://x.org/?q=${L.V}", {})).toBe("https://x.org/?q=");
  });

  it("checks an address that begins with a value when it is used", () => {
    expect(build("${L.V}", { V: "example.com/a b" })).toBe("Scheme");
    expect(build("${L.V}", { V: "www.example.com" })).toBe("https://www.example.com/");
    expect(build("${L.V}", { V: "a@example.com" })).toBe("mailto:a@example.com");
    expect(build("${L.V}/about", { V: "https://example.com/" })).toBe("https://example.com/about");
    for (const value of [
      "javascript:alert(1)",
      " JaVaScRiPt:alert(1)",
      "java\nscript:alert(1)",
      "\u0001javascript:alert(1)",
      "data:text/html,x",
      "//evil.org",
      "/crm",
    ])
      expect([value, build("${L.V}", { V: value })]).toEqual([value, "Scheme"]);
    expect(build("${L.V}", { V: "https://bank.example@evil.org" })).toBe("Invalid");
    expect(build("https://${L.V}/", { V: "javascript:alert(1)" })).toBe("Invalid");
    expect(build("https://${L.V}/", { V: "http://example.com/" })).toBe("https://example.com/");
    expect(build("${L.V}", {})).toBe("Empty");
    expect(build("mailto:${L.V}", {})).toBe("Empty");
  });

  it("puts several records into one address", () => {
    const many = { V: ["a,1", "", "b"], E: ["a@b.org", "", "a@b.org", "c@d.org"] };
    expect(build("https://x.org/?ids=${L.V}", many)).toBe("https://x.org/?ids=a%2C1,,b");
    expect(build("mailto:${L.E}", many)).toBe("mailto:a@b.org,c@d.org");
    expect(build("tel:${L.V}", { V: ["1", "2"] })).toBe("Single");
    expect(build("${L.V}", { V: ["x.org", "y.org"] })).toBe("Single");
    expect(build("https://x.org/?q=${L.V}", { V: "x".repeat(9000) })).toBe("Long");
  });

  it("writes the bytes of the chosen encoding", () => {
    const as = (encoding: AddressEncoding, value: string) =>
      build("https://x.org/?q=${L.V}", { V: value }, encoding).slice("https://x.org/?q=".length);
    expect(as("UTF-8", "şğİ€")).toBe("%C5%9F%C4%9F%C4%B0%E2%82%AC");
    expect(as("UTF-16", "aş")).toBe("a%01%5F");
    expect(as("ISO-8859-9", "şğİı")).toBe("%FE%F0%DD%FD");
    expect(as("ISO-8859-1", "éş€")).toBe("%E9%3F%3F");
    expect(as("GB2312", "中文")).toBe("%D6%D0%CE%C4");
    expect(as("Big5", "中文")).toBe("%A4%A4%A4%E5");
    expect(as("Shift_JIS", "日本ｱ")).toBe("%93%FA%96%7B%B1");
    expect(build("https://x.org/ş?q=ş", {}, "ISO-8859-9")).toBe("https://x.org/%FE?q=%FE");
  });
});
