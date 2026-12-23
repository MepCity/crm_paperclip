import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { apiCatalog } from "./api-catalog";

it("names only calls that exist", () => {
  for (const { method, path } of apiCatalog) {
    const file = join(__dirname, "../../app", path.replace(/\{(\w+)\}/g, "[$1]"), "route.ts");
    expect(existsSync(file), file).toBe(true);
    expect(readFileSync(file, "utf8"), `${method} ${path}`).toMatch(
      new RegExp(`export const ${method}\\b`),
    );
  }
});
