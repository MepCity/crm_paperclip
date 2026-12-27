import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { readArguments } from "./command";
import { makeKeyChecks, missingKeys, repositoryRoot, SETTINGS, storageRoots } from "./settings";

/** Set by the platform, the build or the tests; no installation has to carry them over. */
const NOT_SETTINGS = new Set([
  ...["CI", "NODE_ENV", "NEXT_RUNTIME", "PATH", "TZ"],
  ...["VITEST", "E2E_PORT", "MAIL_TEST_RECIPIENT", "GMAIL_TEST_ORIGIN"],
  // Not set by anybody: the build writes it (apps/web/next.config.ts).
  "CRM_REQUIRED_MIGRATIONS",
]);

function sources(folder: string): string[] {
  return readdirSync(path.join(repositoryRoot, folder), { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.(ts|tsx|mjs)$/.test(entry.name) &&
        !/\.(test|spec)\.|vitest|testing|contract-suite/.test(entry.name) &&
        !/probe/.test(entry.parentPath),
    )
    .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), "utf8"));
}

it("names every variable that the application reads", () => {
  const read = new Set<string>();
  for (const text of ["apps/web/src", "packages/core/src", "packages/db/src"].flatMap(sources)) {
    for (const [, name] of text.matchAll(/\b(?:env|envSource)\.([A-Z][A-Z0-9_]+)\b/g))
      read.add(name ?? "");
    for (const [name] of text.matchAll(/(?<=")(?:GMAIL|DB|MEP|CRM|SECRET_BOX)_[A-Z0-9_]+(?=")/g))
      if (!name.endsWith("_ORG")) read.add(name);
  }
  const known = new Set(SETTINGS.map(({ name }) => name));
  expect([...read].filter((name) => !known.has(name) && !NOT_SETTINGS.has(name))).toEqual([]);
});

it("proves a key without holding it", () => {
  const env = { APP_SECRET: "x".repeat(40) };
  const checks = makeKeyChecks(env);
  expect(JSON.stringify(checks)).not.toContain(env.APP_SECRET);
  expect(missingKeys(checks, env)).toEqual([]);
  expect(missingKeys(checks, { APP_SECRET: "y".repeat(40) })).toEqual(["APP_SECRET"]);
  expect(missingKeys(checks, {})).toEqual(["APP_SECRET"]);
});

it("finds the folders where the server keeps them", () => {
  const web = path.join(repositoryRoot, "apps/web");
  expect(storageRoots({})).toEqual({
    attachments: path.join(web, ".data/attachments"),
    backups: path.join(web, ".data/backups"),
    exports: path.join(web, ".data/exports"),
  });
  expect(storageRoots({ MEP_ATTACHMENTS_DIR: "/files/a" }).backups).toBe("/files/backups");
  expect(storageRoots({ MEP_ATTACHMENTS_DIR: "/files/a" }).exports).toBe("/files/exports");
  expect(storageRoots({ MEP_EXPORTS_DIR: "/other/x" }).exports).toBe("/other/x");
});

it("refuses an option it does not know instead of guessing", () => {
  const read = (...args: string[]) => readArguments(args, ["--from"], ["--replace"]);
  expect(read("--", "--from", "x", "--replace")?.get("--from")).toBe("x");
  for (const wrong of [["--force"], ["--from"], ["--from", "--replace"], ["x"]])
    expect(read(...wrong)).toBeUndefined();
});
