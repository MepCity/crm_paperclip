import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AppError, ValidationError } from "../errors";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addTestMember, createTestOrganization } from "../testing";
import { fakeService } from "./fake-service";
import type { ConnectionInput } from "./model";
import {
  callConnection as call,
  createConnection,
  listConnections,
  secretsReady,
  updateConnection,
} from "./service";

const SECRET = "zeynep-gizli-anahtar";
let service: Awaited<ReturnType<typeof fakeService>>;
beforeAll(async () => {
  service = await fakeService((request, response) => {
    response.writeHead(request.headers["x-api-key"] === SECRET ? 200 : 401).end("ok");
  });
});
const callConnection = (ctx: OrgContext, request: unknown) =>
  call(ctx, request, { network: service.network });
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
const problem = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error: AppError) =>
      error.messageKey === "checkFields"
        ? (error as ValidationError).fieldErrors
        : error.messageKey,
  );

it("seals the secret and never gives it back", async () => {
  const { ctx } = await createTestOrganization();
  const saved = await createConnection(ctx, input);
  expect(saved.hosts).toEqual(["api.example.test"]);
  expect(JSON.stringify([saved, await listConnections(ctx)])).not.toContain(SECRET);
  const [row] = (
    await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT row_to_json(c)::text AS all FROM connections c`),
    )
  ).rows as { all: string }[];
  expect(row?.all).toContain('"secret":"v1.test.');
  expect(row?.all).not.toContain(SECRET);

  // Without a new secret nobody can send the stored one to another host.
  const { secret: _secret, ...rest } = input;
  const change = (over: Partial<ConnectionInput>, revision = 1) =>
    updateConnection(ctx, saved.id, { ...rest, ...over }, revision);
  expect(await problem(change({ hosts: ["api.example.test", "other.example.test"] }))).toEqual({
    secret: ["reenter"],
  });
  expect(await problem(change({ kind: "bearer" }))).toEqual({ secret: ["reenter"] });
  expect(await problem(change({}, 7))).toBe("functionChanged");
  await change({ name: "Kargo 2" });
  expect(
    (await callConnection(ctx, { connection: "kargo", url: "https://api.example.test/" })).status,
  ).toBe(200);
  expect(await listConnections(ctx)).toMatchObject([{ name: "Kargo 2", lastStatus: 200 }]);

  await change({ active: false }, 2);
  expect(
    await problem(callConnection(ctx, { connection: "Kargo", url: "https://api.example.test/" })),
  ).toBe("connectionOff");
});

it("refuses what could reach an internal network, and says when no key is set", async () => {
  const { ctx } = await createTestOrganization();
  for (const host of ["localhost", "10.0.0.1", "[::1]", "db.internal", "http://a.example.com"])
    expect(await problem(createConnection(ctx, { ...input, hosts: [host] })), host).toEqual({
      "hosts.0": ["invalid"],
    });
  expect(await problem(createConnection(ctx, { ...input, keyName: "Host" }))).toEqual({
    keyName: ["invalid"],
  });
  vi.stubEnv("SECRET_BOX_KEYS", "");
  expect(secretsReady()).toBe(false);
  expect(await problem(createConnection(ctx, input))).toBe("secretKeyMissing");
  // A public service needs no key.
  await createConnection(ctx, { ...input, kind: "none", secret: "" });
});

it("belongs to one organization and to its administrators", async () => {
  const { ctx } = await createTestOrganization();
  const { id } = await createConnection(ctx, input);
  const { ctx: member } = await addTestMember(ctx, "member");
  const { ctx: stranger } = await createTestOrganization();
  expect(await problem(listConnections(member))).toBe("forbidden");
  expect(await problem(updateConnection(member, id, input, 1))).toBe("forbidden");
  expect(await problem(updateConnection(stranger, id, input, 1))).toBe("connectionNotFound");
  const url = "https://api.example.test/";
  expect(await problem(callConnection(stranger, { connection: "Kargo", url }))).toBe(
    "connectionNotFound",
  );
  // A sealed secret copied into another organization stays closed.
  const [row] = (await withOrg(ctx, (tx) => tx.execute(sql`SELECT secret FROM connections`)))
    .rows as { secret: string }[];
  const other = await createConnection(stranger, input);
  await withOrg(stranger, (tx) =>
    tx.execute(sql`UPDATE connections SET secret = ${row?.secret} WHERE id = ${other.id}`),
  );
  expect(await problem(callConnection(stranger, { connection: "Kargo", url }))).toBe(
    "secretUnreadable",
  );
});
