import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseVariant, isEmbedded, isProgram, unnamedVisitor, visitorMark } from "./ab-visitors";

afterEach(() => vi.unstubAllEnvs());

const VISITORS = Array.from({ length: 10_000 }, (_, index) => `visitor-${index}`);
const test = (samplePercent: number, shares: number[]) => ({
  secret: "a secret of the test",
  samplePercent,
  variants: shares.map((share, position) => ({ position, share })),
});
function tally(plan: ReturnType<typeof test>) {
  const seen = plan.variants.map(() => 0);
  let out = 0;
  for (const visitor of VISITORS) {
    const chosen = chooseVariant(plan, visitor);
    if (chosen) seen[chosen.position] = (seen[chosen.position] ?? 0) + 1;
    else out += 1;
  }
  return { seen, out };
}
/** Pearson's statistic; above the bound such a split has a chance of 1 in 1000. */
const chiSquared = (seen: number[], expected: number[]) =>
  seen.reduce(
    (sum, count, index) => sum + (count - (expected[index] ?? 0)) ** 2 / (expected[index] ?? 1),
    0,
  );

describe("10,000 visitors", () => {
  it("are split by the shares", () => {
    const { seen, out } = tally(test(100, [50, 30, 20]));
    expect(out).toBe(0);
    expect(chiSquared(seen, [5000, 3000, 2000])).toBeLessThan(13.8);
  });

  it("take part by the sample, and the split inside it stays the same", () => {
    const { seen, out } = tally(test(40, [50, 50]));
    expect(chiSquared([out, 10_000 - out], [6000, 4000])).toBeLessThan(10.8);
    const half = (10_000 - out) / 2;
    expect(chiSquared(seen, [half, half])).toBeLessThan(10.8);
  });

  it("see the same thing again, and something else in another test", () => {
    const plan = test(100, [50, 50]);
    const again = { ...plan, secret: "the secret of another test" };
    let moved = 0;
    for (const visitor of VISITORS) {
      expect(chooseVariant(plan, visitor)).toBe(chooseVariant(plan, visitor));
      if (chooseVariant(plan, visitor) !== chooseVariant(again, visitor)) moved += 1;
    }
    expect(moved).toBeGreaterThan(4_700);
    expect(moved).toBeLessThan(5_300);
  });

  it("have marks of their own that do not show who they are", () => {
    const marks = new Set(VISITORS.map((visitor) => visitorMark("secret", visitor)));
    expect(marks.size).toBe(10_000);
    expect([...marks].join()).not.toContain("visitor");
    expect(visitorMark("secret", "one")).not.toBe(visitorMark("other", "one"));
  });
});

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

describe("who is counted", () => {
  it.each([
    [undefined, true],
    ["", true],
    ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", true],
    ["Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)", true],
    ["facebookexternalhit/1.1", true],
    ["curl/8.7.1", true],
    [CHROME.replace("Chrome", "HeadlessChrome"), true],
    [CHROME, false],
    // A phone, not a robot.
    ["Mozilla/5.0 (Linux; Android 9; CUBOT X19) AppleWebKit/537.36 Chrome/143.0 Mobile", false],
  ])("%s is a program: %s", (agent, program) => {
    expect(isProgram(new Headers(agent === undefined ? {} : { "user-agent": agent }))).toBe(
      program,
    );
  });

  it("does not count pages the browser opens ahead", () => {
    expect(isProgram(new Headers({ "user-agent": CHROME, "sec-purpose": "prefetch" }))).toBe(true);
  });

  it.each([
    [{ "sec-fetch-dest": "iframe" }, true],
    [{ "sec-fetch-dest": "document", referer: "https://shop.example/" }, false],
    [{ referer: "https://shop.example/page" }, true],
    [{ referer: "http://crm.example/crm/x" }, false],
    [{}, false],
  ])("%j is embedded: %s", (headers, embedded) => {
    expect(
      isEmbedded(
        new Request("http://crm.example/f/key", {
          headers: { host: "crm.example", ...headers } as Record<string, string>,
        }),
      ),
    ).toBe(embedded);
  });

  it("tells visitors without cookies apart only behind a proxy that names them", () => {
    const headers = (ip: string) =>
      new Headers({ "x-forwarded-for": ip, "user-agent": CHROME, "accept-language": "tr" });
    vi.stubEnv("TRUST_PROXY", "");
    expect(unnamedVisitor(headers("192.0.2.1"))).toBeNull();
    vi.stubEnv("TRUST_PROXY", "1");
    expect(unnamedVisitor(headers("192.0.2.1"))).toBe(unnamedVisitor(headers("192.0.2.1")));
    expect(unnamedVisitor(headers("192.0.2.1"))).not.toBe(unnamedVisitor(headers("192.0.2.2")));
  });
});
