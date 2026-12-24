import { afterEach, describe, expect, it } from "vitest";
import { resetAuthThrottleForTests } from "../auth/throttle";
import { readServerAddress } from "./catalogue";
import {
  allowsRedirect,
  findClient,
  isRedirectUri,
  redirectTarget,
  registerClient,
} from "./clients";
import { answersChallenge, newToken, organizationOf } from "./secrets";

afterEach(resetAuthThrottleForTests);
const ORG = "0190a0c2-7f6b-7c3a-9d1e-2b3c4d5e6f70";
const client = (redirect_uris: string[], client_name = "Test client") => {
  const made = registerClient({ client_name, redirect_uris });
  if (!made) throw new Error("not registered");
  return made;
};

describe("where an answer may go", () => {
  it("takes https, this computer and an installed application, nothing a browser runs itself", () => {
    for (const uri of [
      "https://client.example/callback",
      "http://localhost:8787/callback",
      "http://127.0.0.1/",
      "http://[::1]:1234/cb",
      "editor://some.extension/oauth/callback",
      "com.example.app://callback",
    ])
      expect(isRedirectUri(uri), uri).toBe(true);
    for (const uri of [
      "http://client.example/callback",
      "http://localhost.example/callback",
      "https://client.example/callback#part",
      "https://user:secret@client.example/",
      "javascript://client.example/%0aalert(1)",
      "data://text/html,x",
      "/callback",
      "",
      `https://client.example/${"x".repeat(600)}`,
    ])
      expect(isRedirectUri(uri), uri).toBe(false);
  });

  it("opens no part of the operating system and no other computer", () => {
    for (const scheme of [
      ...["ms-msdt", "ms-settings", "MS-Word", "search-ms", "shell", "intent", "chrome"],
      ...["x-apple.systempreferences", "applescript", "smb", "afp", "ssh", "telnet", "ldap"],
    ])
      expect(isRedirectUri(`${scheme}://host/callback`), scheme).toBe(false);
  });

  it("compares the whole address, but not the port of this computer", () => {
    const known = client(["https://client.example/cb", "http://127.0.0.1:33418/"]);
    expect(allowsRedirect(known, "https://client.example/cb")).toBe(true);
    expect(allowsRedirect(known, "http://127.0.0.1:50123/")).toBe(true);
    for (const uri of [
      "https://client.example/cb/more",
      "https://client.example/cb?next=1",
      "https://client.example:8443/cb",
      "http://localhost:33418/",
      "http://127.0.0.1:33418/other",
    ])
      expect(allowsRedirect(known, uri), uri).toBe(false);
  });

  it("says when the answer stays on the computer", () => {
    expect(redirectTarget("https://client.example/cb")).toEqual({
      host: "client.example",
      local: false,
    });
    expect(redirectTarget("http://localhost:8787/cb")).toEqual({
      host: "localhost:8787",
      local: true,
    });
    expect(redirectTarget("editor://ext/cb")).toEqual({ host: "editor", local: true });
  });
});

describe("clients", () => {
  it("knows a registered client again by its id alone", async () => {
    const made = client(
      ["https://client.example/cb", "http://client.example/no"],
      "  A\u202Eb\n c ",
    );
    expect(made).toMatchObject({ name: "A b c", redirectUris: ["https://client.example/cb"] });
    expect(await findClient(made.id, "someone")).toEqual(made);
  });

  it("refuses an id that was changed or never given out", async () => {
    const [kind, payload, signature] = client(["https://client.example/cb"]).id.split(".");
    const other = Buffer.from(JSON.stringify(["A", ["https://evil.example/"]])).toString(
      "base64url",
    );
    for (const id of [
      `${kind}.${other}.${signature}`,
      `${kind}.${payload}.${"A".repeat(43)}`,
      `${kind}.${payload}`,
      "unknown",
      "http://client.example/metadata.json",
      "https://client.example",
    ])
      expect(await findClient(id, "someone"), id).toBeNull();
  });

  it("registers nobody without an address for the answer", () => {
    for (const metadata of [
      null,
      {},
      { redirect_uris: [] },
      { redirect_uris: ["http://client.example/"] },
      {
        redirect_uris: Array(10)
          .fill("")
          .map((_, i) => `https://a.example/${i}${"x".repeat(450)}`),
      },
    ])
      expect(registerClient(metadata)).toBeNull();
  });

  it("reads no metadata document from an internal network", async () => {
    const network = { resolve: async () => [{ address: "10.0.0.5", family: 4 }] };
    expect(
      await findClient("https://inside.example/client.json", "someone", { network }),
    ).toBeNull();
  });
});

describe("addresses and secrets", () => {
  it("reads only the address of a server of ours", () => {
    const origin = "https://crm.example";
    expect(readServerAddress(`${origin}/mcp/acme/crm-data-insights`, origin)).toMatchObject({
      orgSlug: "acme",
      server: { name: "crm-data-insights" },
    });
    for (const address of [
      "https://other.example/mcp/acme/crm-data-insights",
      `${origin}/mcp/acme/crm-automation`,
      `${origin}/mcp/acme/crm-data-insights/more`,
      `${origin}/mcp/acme/crm-data-insights?x=1`,
      "nonsense",
    ])
      expect(readServerAddress(address, origin), address).toBeNull();
  });

  it("finds the organization in a token of the right kind only", () => {
    expect(organizationOf("access", newToken("access", ORG))).toBe(ORG);
    expect(organizationOf("access", newToken("refresh", ORG))).toBeNull();
    expect(organizationOf("access", "crmaccess_x_y")).toBeNull();
    const underscores = `crmaccess_${ORG.replaceAll("-", "")}_${"_".repeat(43)}`;
    expect(organizationOf("access", underscores)).toBe(ORG);
  });

  it("checks the proof of the example in RFC 7636", () => {
    const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    expect(answersChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", challenge)).toBe(true);
    expect(answersChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXl", challenge)).toBe(false);
    expect(answersChallenge("short", challenge)).toBe(false);
  });
});
