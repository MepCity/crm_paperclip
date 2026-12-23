import { randomBytes } from "node:crypto";
import { listAudit } from "@crm/core/audit-log";
import { createConnection } from "@crm/core/connections";
import { fakeService } from "@crm/core/connections/fake-service";
import type { ConnectionInput } from "@crm/core/connections/model";
import { createTestOrganization } from "@crm/core/testing";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getFunctions } from "@/lib/functions";

const { network } = vi.hoisted(() => ({ network: { current: null as unknown } }));
// The code of functions goes out through the application; only the way out is replaced.
vi.mock("@crm/core/connections", async (original) => {
  const real = await original<typeof import("@crm/core/connections")>();
  return {
    ...real,
    callConnection: (ctx: never, request: unknown) =>
      real.callConnection(ctx, request, { network: network.current as never }),
  };
});

const SECRET = "zeynep-gizli-anahtar";
let service: Awaited<ReturnType<typeof fakeService>>;
beforeAll(async () => {
  service = await fakeService((request, response) => {
    response.writeHead(request.headers["x-api-key"] === SECRET ? 200 : 401, {
      "content-type": "application/json",
    });
    response.end(JSON.stringify({ got: request.headers["x-api-key"] ?? null, body: request.text }));
  });
  network.current = service.network;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await service.close();
});
beforeEach(() => {
  vi.stubEnv("SECRET_BOX_KEYS", `test:${randomBytes(32).toString("base64")}`);
  vi.stubEnv("SECRET_BOX_ACTIVE_KEY_ID", "test");
});

const input: ConnectionInput = {
  name: "Kargo",
  apiName: "Kargo",
  kind: "api_key",
  hosts: ["API.example.test"],
  placement: "header",
  keyName: "X-Api-Key",
  secret: SECRET,
};
it("is used from the code of a function without showing the secret", async () => {
  const { ctx } = await createTestOrganization();
  await createConnection(ctx, input);
  const functions = getFunctions();
  const run = async (code: string) => {
    const made = await functions.create(ctx, {
      name: "Call",
      apiName: `c_${crypto.randomUUID().slice(0, 8)}`,
      description: "",
      category: "button",
    });
    await functions.save(ctx, made.id, { code, arguments: [] }, made.revision);
    const { runId } = await functions.runForButton(ctx, { functionId: made.id });
    return functions.getRun(ctx, runId);
  };
  const call = (more = "") =>
    `crm.invokeUrl({ connection: "Kargo", url: "https://api.example.test/x"${more} })`;
  const done = await run(
    `const a = ${call(', type: "POST", body: { no: 1 }')}; log(a.body); return a`,
  );
  expect(done).toMatchObject({
    status: "done",
    result: { status: 200, body: { got: "•••", body: '{"no":1}' } },
  });
  expect(JSON.stringify(done)).not.toContain(SECRET);
  expect(
    await run(`return crm.invokeUrl({ connection: "Kargo", url: "https://169.254.169.254/" })`),
  ).toMatchObject({ message: expect.stringContaining("does not allow the host") });
  expect(await run(`for (let i = 0; i < 25; i++) ${call()}`)).toMatchObject({
    status: "failed",
    reason: "call_limit",
  });
  const { entries } = await listAudit(ctx, {});
  expect(JSON.stringify(entries)).not.toContain(SECRET);
}, 30_000);
