import path from "node:path";
import { defineConfig } from "vitest/config";
import { enforceVitestGuard } from "./scripts/vitest-guard";

enforceVitestGuard();

const exclude = ["**/node_modules/**", "**/.next/**", "**/e2e/**"];

// Several agents run verify on this one machine at the same time. Without a cap each run
// starts a worker per core and the machine stalls. Override with MEP_TEST_WORKERS.
const maxWorkers = Number(process.env.MEP_TEST_WORKERS ?? 2);

// Tests read the English interface unless they set the language themselves.
const env = { CRM_DEFAULT_LANGUAGE: "en" };

export default defineConfig({
  test: {
    maxWorkers,
    projects: [
      {
        test: {
          name: "unit",
          env,
          alias: { "@": path.resolve(__dirname, "./apps/web/src") },
          include: ["{apps,packages,scripts}/**/*.test.ts"],
          exclude: [...exclude, "**/*.int.test.ts"],
        },
      },
      {
        test: {
          name: "component",
          env,
          include: ["apps/web/**/*.test.tsx"],
          exclude,
          environment: "jsdom",
          // Filter-panel flows in jsdom take about 10s per test on this shared
          // machine and were measured at 18s under load, so 15s failed verify.
          testTimeout: 45_000,
          setupFiles: ["./apps/web/src/test/setup.ts"],
          alias: {
            "@": path.resolve(__dirname, "./apps/web/src"),
          },
        },
      },
      {
        test: {
          name: "integration",
          env,
          alias: { "@": path.resolve(__dirname, "./apps/web/src") },
          include: ["{apps,packages,scripts}/**/*.int.test.ts"],
          exclude,
          globalSetup: ["./packages/db/src/vitest-global-setup.ts"],
          setupFiles: [
            "./packages/db/src/vitest-setup.ts",
            "./packages/core/src/vitest-auth-setup.ts",
          ],
          maxWorkers: 2,
          sequence: { groupOrder: 1 },
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
