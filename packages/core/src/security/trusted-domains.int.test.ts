import { describe, expect, it } from "vitest";
import { listAudit } from "../audit-log";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { parseDomain, TRUSTED_DOMAIN_LIMITS } from "./domain-model";
import {
  deleteTrustedDomain,
  listTrustedDomains,
  requestTrusted,
  saveTrustedDomain,
} from "./trusted-domains";

describe("trusted domains", () => {
  it("reads one host name in the forms people type it", () => {
    for (const text of [
      "example.com",
      " Example.com. ",
      "https://example.com/",
      "http://example.com",
    ])
      expect(parseDomain(text)).toBe("example.com");
    expect(parseDomain("müşteri.example")).toBe("xn--mteri-kva70e.example");
    for (const text of [
      ...["", "example", "localhost", "*.example.com", "example.com:8443", "example.com/path"],
      ...["https://a@example.com", "ftp://example.com", "192.0.2.7", "2130706433", "[::1]"],
      ...["example.com?x=1", "exa mple.com", "example..com", "-a.example.com", "javascript:x"],
    ])
      expect(parseDomain(text), text).toBeNull();
  });

  it("trusts exactly the listed host over https, in this organization only", async () => {
    const { ctx } = await createTestOrganization();
    const other = await createTestOrganization();
    await saveTrustedDomain(ctx, null, { name: "Kargo", domain: "https://API.example.com/" });
    // Past the list, the address behind the name is checked: here it belongs to our own network.
    const network = { resolve: async () => [{ address: "127.0.0.1", family: 4 }] };
    const ask = (url: string, reader = ctx) => requestTrusted(reader, { url }, { network });
    for (const url of ["https://api.example.com/v1?x=1", "https://api.example.com:443/"])
      await expect(ask(url), url).rejects.toMatchObject({ messageKey: "connectionAddress" });
    for (const url of [
      "https://example.com/",
      "https://x.api.example.com/",
      "https://api.example.com.evil.example/",
      "https://api.example.com@evil.example/",
    ])
      await expect(ask(url), url).rejects.toMatchObject({ messageKey: "trustedDomainRefused" });
    for (const url of [
      "http://api.example.com/",
      "https://api.example.com:8443/",
      "https://user@api.example.com/",
    ])
      await expect(ask(url), url).rejects.toMatchObject({ messageKey: "connectionHttps" });
    for (const url of ["//api.example.com/", "nothing"])
      await expect(ask(url), url).rejects.toMatchObject({ messageKey: "connectionUrl" });
    await expect(ask("https://api.example.com/", other.ctx)).rejects.toMatchObject({
      messageKey: "trustedDomainRefused",
    });
    expect(await listTrustedDomains(other.ctx)).toEqual([]);
  });

  it("is kept by administrators, without doubles, up to a limit, and audited", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: standard } = await addAccessTestMember(ctx);
    const input = { name: "A", domain: "a.example.com" };
    for (const work of [
      () => listTrustedDomains(standard),
      () => saveTrustedDomain(standard, null, input),
      () => deleteTrustedDomain(standard, crypto.randomUUID()),
    ])
      await expect(work()).rejects.toMatchObject({
        messageKey: "trustedDomainAdministratorsOnly",
      });
    await saveTrustedDomain(ctx, null, input);
    await expect(
      saveTrustedDomain(ctx, null, { name: "B", domain: "A.Example.Com" }),
    ).rejects.toMatchObject({ messageKey: "trustedDomainTaken" });
    const [first] = await listTrustedDomains(ctx);
    const id = String(first?.id);
    await saveTrustedDomain(ctx, id, { ...input, domain: "b.example.com" });
    await expect(requestTrusted(ctx, { url: "https://a.example.com/" })).rejects.toMatchObject({
      messageKey: "trustedDomainRefused",
    });
    const other = await createTestOrganization();
    await expect(deleteTrustedDomain(other.ctx, id)).rejects.toMatchObject({ code: "not_found" });
    await deleteTrustedDomain(ctx, id);
    const { entries } = await listAudit(ctx, { entity: "setting:trusted_domains" });
    expect(entries.map(({ action, targetName }) => [action, targetName])).toEqual([
      ["deleted", "b.example.com"],
      ["updated", "b.example.com"],
      ["created", "a.example.com"],
    ]);
    // Two places are left. A hundred savers at once would wait for a connection longer than the
    // pool allows on a busy computer, and fail for that reason instead.
    const add = (index: number) =>
      saveTrustedDomain(ctx, null, { name: "N", domain: `n${index}.example.com` });
    for (let index = 2; index < TRUSTED_DOMAIN_LIMITS.domains; index++) await add(index);
    const last = [0, 1, 2, 3].map((index) => add(TRUSTED_DOMAIN_LIMITS.domains + index));
    const results = await Promise.allSettled(last);
    const refused = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    expect(refused).toMatchObject([
      { messageKey: "trustedDomainTooMany" },
      { messageKey: "trustedDomainTooMany" },
    ]);
    expect(await listTrustedDomains(ctx)).toHaveLength(TRUSTED_DOMAIN_LIMITS.domains);
  });
});
