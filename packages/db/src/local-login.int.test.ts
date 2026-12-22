import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { localAppUrl } from "./local-login";

const role = `local_login_${process.pid}`;
const directory = mkdtempSync(join(tmpdir(), "local-login-"));
const passwordFile = join(directory, "password");
const databaseUrl = () => new URL(process.env.DATABASE_URL ?? "");
const cluster = {
  urlFor(database: string) {
    const url = databaseUrl();
    url.pathname = `/${database}`;
    return url.toString();
  },
};
async function query(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql)).rows;
  } finally {
    await client.end();
  }
}

beforeAll(() => query(cluster.urlFor("postgres"), `create role ${role} nologin`));
afterAll(async () => {
  await query(cluster.urlFor("postgres"), `drop role if exists ${role}`);
  rmSync(directory, { recursive: true, force: true });
});

it("gives the embedded cluster a working login that stays the same", async () => {
  const options = {
    explicit: undefined,
    cluster,
    database: databaseUrl().pathname.slice(1),
    passwordFile,
    role,
  };
  const [first, second] = await Promise.all([localAppUrl(options), localAppUrl(options)]);
  expect(second).toBe(first);
  expect(await query(first, "select current_user as name")).toEqual([{ name: role }]);
  expect(statSync(passwordFile).mode & 0o777).toBe(0o600);
});

it("keeps an explicit value and refuses to change a foreign server", async () => {
  const rest = { database: "crm", passwordFile, role };
  await expect(localAppUrl({ ...rest, explicit: "postgres://given", cluster })).resolves.toBe(
    "postgres://given",
  );
  await expect(localAppUrl({ ...rest, explicit: undefined, cluster: undefined })).rejects.toThrow(
    "CRM_DATABASE_URL is required",
  );
});
