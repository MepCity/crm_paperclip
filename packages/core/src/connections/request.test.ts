import type { IncomingMessage } from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppError } from "../errors";
import { fakeService, PUBLIC_ADDRESS } from "./fake-service";
import { CONNECTION_LIMITS, isHostName, type OutsideRequest, outsideRequestSchema } from "./model";
import { type ConnectionAccess, type Network, requestOutside } from "./request";

const SECRET = "p@ss word/+&1";
const access: ConnectionAccess = {
  kind: "bearer",
  hosts: ["api.example.test"],
  placement: null,
  keyName: "",
  userName: "",
  secret: SECRET,
};
let service: Awaited<ReturnType<typeof fakeService>>;
let seen: (IncomingMessage & { text: string })[] = [];

beforeAll(async () => {
  service = await fakeService((request, response) => {
    seen.push(request);
    const url = new URL(request.url ?? "/", "https://api.example.test");
    const to = url.searchParams.get("to");
    if (url.pathname === "/redirect")
      return response
        .writeHead(Number(url.searchParams.get("status") ?? 302), { location: to ?? "" })
        .end();
    if (url.pathname === "/loop") return response.writeHead(302, { location: "/loop" }).end();
    if (url.pathname === "/slow") return;
    if (url.pathname === "/large") {
      response.writeHead(200);
      const chunk = Buffer.alloc(64 * 1024, "x");
      const more = () => {
        while (!response.destroyed && response.write(chunk));
        response.once("drain", more);
      };
      return more();
    }
    if (url.pathname === "/gzip")
      return response.writeHead(200, { "content-encoding": "gzip" }).end("x");
    if (url.pathname === "/text")
      return response
        .writeHead(404, { "content-type": "text/plain", "set-cookie": "a=b" })
        .end("yok");
    response.writeHead(200, { "content-type": "application/json; charset=utf-8", "x-key": SECRET });
    response.end(
      JSON.stringify({
        method: request.method,
        path: request.url,
        authorization: request.headers.authorization,
        basic: Buffer.from(SECRET).toString("base64"),
        key: request.headers["x-api-key"],
        text: request.text,
        type: request.headers["content-type"],
      }),
    );
  });
});
afterAll(() => service.close());

const ask = (
  given: Partial<OutsideRequest> & { url: string },
  over: Partial<ConnectionAccess> = {},
  network: Network = service.network,
  milliseconds?: number,
) => {
  seen = [];
  return requestOutside(
    { ...access, ...over },
    outsideRequestSchema.parse({ connection: "X", ...given }),
    { network, ...(milliseconds ? { milliseconds } : {}) },
  );
};
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error: AppError) => error.messageKey,
  );

it("signs in and hides the key in whatever the service repeats", async () => {
  const answer = await ask({ url: "https://api.example.test/echo", parameters: { q: "ığ&=" } });
  expect(seen[0]?.headers.authorization).toBe(`Bearer ${SECRET}`);
  expect(seen[0]?.headers.host).toBe("api.example.test");
  expect(answer.status).toBe(200);
  expect(answer.body).toMatchObject({ method: "GET", authorization: "Bearer •••", basic: "•••" });
  expect(JSON.stringify(answer)).not.toContain(SECRET);

  await ask({ url: "https://api.example.test/" }, { kind: "basic", userName: "ada" });
  expect(seen[0]?.headers.authorization).toBe(
    `Basic ${Buffer.from(`ada:${SECRET}`).toString("base64")}`,
  );
  await ask(
    { url: "https://api.example.test/" },
    { kind: "api_key", placement: "header", keyName: "X-Api-Key" },
  );
  expect(seen[0]?.headers["x-api-key"]).toBe(SECRET);
  const query = await ask(
    { url: "https://api.example.test/?key=mine" },
    { kind: "api_key", placement: "query", keyName: "key" },
  );
  expect(new URL(seen[0]?.url ?? "", "https://x").searchParams.getAll("key")).toEqual([SECRET]);
  expect(JSON.stringify(query)).not.toMatch(/p%40ss|p@ss/);
});

it("sends forms, JSON and texts", async () => {
  const url = "https://api.example.test/echo";
  expect(await ask({ url, type: "post", parameters: { a: "x y", b: 1 } })).toMatchObject({
    body: { method: "POST", text: "a=x+y&b=1", type: "application/x-www-form-urlencoded" },
  });
  expect(await ask({ url, type: "PUT", body: { ad: "Şule" } })).toMatchObject({
    body: { text: '{"ad":"Şule"}', type: "application/json" },
  });
  expect(
    await ask({ url, type: "PATCH", body: "<a/>", headers: { "Content-Type": "text/xml" } }),
  ).toMatchObject({ body: { text: "<a/>", type: "text/xml" } });
  expect(await ask({ url: "https://api.example.test/text" })).toEqual({
    status: 404,
    headers: expect.not.objectContaining({ "set-cookie": expect.anything() }),
    body: "yok",
  });
});

it("goes only to https hosts the connection names", async () => {
  for (const [url, key] of [
    ["http://api.example.test/", "connectionHttps"],
    ["https://api.example.test:8443/", "connectionHttps"],
    ["https://ada:x@api.example.test/", "connectionHttps"],
    ["https://evil.example.test/", "connectionHost"],
    ["https://api.example.test.evil.test/", "connectionHost"],
    ["https://api.example.test./", "connectionHost"],
    ["https://127.0.0.1/", "connectionHost"],
    ["https://2130706433/", "connectionHost"],
    ["https://[::1]/", "connectionHost"],
    ["file:///etc/passwd", "connectionHttps"],
    ["//api.example.test", "connectionUrl"],
  ] as const)
    expect(await refusal(ask({ url })), url).toBe(key);
  expect(seen).toEqual([]);
  for (const host of [
    "localhost",
    "127.0.0.1",
    "0x7f.1",
    "db.internal",
    "a..test",
    "*.x.test",
    "[::1]",
  ])
    expect(isHostName(host), host).toBe(false);
  expect(isHostName("xn--ada-0na.example.com")).toBe(true);
});

it("never reaches an internal address, whatever a name answers", async () => {
  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "192.168.1.1",
    "172.16.0.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "64:ff9b::7f00:1",
  ]) {
    const network: Network = {
      ...service.network,
      // One bad address among good ones is enough.
      resolve: async () => [PUBLIC_ADDRESS, { address, family: address.includes(":") ? 6 : 4 }],
    };
    expect(await refusal(ask({ url: "https://api.example.test/" }, {}, network)), address).toBe(
      "connectionAddress",
    );
  }
  expect(seen).toEqual([]);
});

it("checks every redirect like the first address", async () => {
  const via = (to: string, status = 302) =>
    `https://api.example.test/redirect?status=${status}&to=${encodeURIComponent(to)}`;
  expect(await ask({ url: via("/echo") })).toMatchObject({ body: { path: "/echo" } });
  expect(await refusal(ask({ url: via("https://evil.example.test/") }))).toBe("connectionHost");
  expect(await refusal(ask({ url: via("http://api.example.test/") }))).toBe("connectionHttps");
  expect(await refusal(ask({ url: "https://api.example.test/loop" }))).toBe("connectionRedirects");
  expect(seen).toHaveLength(CONNECTION_LIMITS.redirects + 1);

  // The name turns to an internal address between two hops.
  let asked = 0;
  const turning: Network = {
    ...service.network,
    resolve: async () => [asked++ ? { address: "169.254.169.254", family: 4 } : PUBLIC_ADDRESS],
  };
  expect(await refusal(ask({ url: via("/echo") }, {}, turning))).toBe("connectionAddress");

  // Another host the connection names is reached, without the key.
  const both = { hosts: ["api.example.test", "other.example.test"] };
  await ask({ url: via("https://other.example.test/echo") }, both);
  expect(seen.map(({ headers }) => [headers.host, headers.authorization])).toEqual([
    ["api.example.test", `Bearer ${SECRET}`],
    ["other.example.test", undefined],
  ]);
  const posted = await ask({ url: via("/echo", 307), type: "POST", body: "x" });
  expect(posted.body).toMatchObject({ method: "POST", text: "x" });
  const seeOther = await ask({ url: via("/echo", 303), type: "POST", body: "x" });
  expect(seeOther.body).toMatchObject({ method: "GET", text: "" });
});

it("ends what takes too long or gives too much", async () => {
  expect(
    await refusal(ask({ url: "https://api.example.test/slow" }, {}, service.network, 200)),
  ).toBe("connectionTime");
  const silent: Network = { resolve: () => new Promise(() => {}) };
  expect(await refusal(ask({ url: "https://api.example.test/" }, {}, silent, 100))).toBe(
    "connectionTime",
  );
  expect(await refusal(ask({ url: "https://api.example.test/large" }))).toBe("connectionSize");
  expect(await refusal(ask({ url: "https://api.example.test/gzip" }))).toBe("connectionFailed");
});

it("trusts only a valid certificate", async () => {
  const { connect } = service.network;
  const network: Network = {
    ...service.network,
    connect: { address: "127.0.0.1", port: connect?.port ?? 0, ca: "" },
  };
  expect(await refusal(ask({ url: "https://api.example.test/" }, {}, network))).toBe(
    "connectionFailed",
  );
  expect(seen).toEqual([]);
});

it("does not let code decide who asks", async () => {
  for (const name of [
    "Host",
    "authorization",
    "Cookie",
    "Content-Length",
    "Transfer-Encoding",
    "Proxy-X",
    "a b",
  ])
    expect(
      await refusal(ask({ url: "https://api.example.test/", headers: { [name]: "x" } })),
      name,
    ).toBe("connectionHeader");
  expect(
    await refusal(ask({ url: "https://api.example.test/", headers: { "X-A": "a\r\nHost: b" } })),
  ).toBe("connectionHeader");
});
