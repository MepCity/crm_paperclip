import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isInternalAddress, sendWebhook } from "./webhook";

describe("webhook addresses", () => {
  let port = 0;
  let calls = 0;
  const server = createServer((_request, response) => {
    calls++;
    response.end("secret");
  });
  beforeAll(async () => {
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => server.close());

  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "not an address",
  ])("treats %s as internal", (address) => {
    expect(isInternalAddress(address)).toBe(true);
  });

  it.each(["8.8.8.8", "172.32.0.1", "2606:4700:4700::1111"])("allows %s", (address) => {
    expect(isInternalAddress(address)).toBe(false);
  });

  it.each([
    "http://127.0.0.1:PORT/",
    "http://localhost:PORT/",
    "http://2130706433:PORT/",
    "http://0x7f.1:PORT/",
    "http://[::1]:PORT/",
    "http://[::ffff:127.0.0.1]:PORT/",
    "http://user:pass@8.8.8.8/",
    "ftp://8.8.8.8/",
  ])("never connects to %s", async (url) => {
    await expect(
      sendWebhook({ method: "POST", url: url.replace("PORT", String(port)), payload: {} }),
    ).rejects.toMatchObject({ name: "BlockedAddressError" });
    expect(calls).toBe(0);
  });
});
