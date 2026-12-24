import { getAccessSnapshot } from "@crm/core/access";
import { removeApp } from "@crm/core/apps";
import { createTestOrganization, installTestApps } from "@crm/core/testing";
import { expect, it, vi } from "vitest";
import { ofOpenModules, requireOwnModule } from "./own-module";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("404");
  },
}));

it("closes the addresses and rows of an app until it is installed, and again after", async () => {
  const { ctx } = await createTestOrganization();
  const rows = [{ module: "Leads" }, { module: "Projects" }, { module: null }];
  const shown = async () => (await ofOpenModules(ctx, Promise.resolve(rows))).length;

  expect((await getAccessSnapshot(ctx)).closedApps?.has("projects")).toBe(true);
  await expect(requireOwnModule(ctx, "Projects")).rejects.toThrow("404");
  await expect(requireOwnModule(ctx, "Leads")).resolves.toBeUndefined();
  expect(await shown()).toBe(2);

  await installTestApps(ctx, "projects");
  await expect(requireOwnModule(ctx, "Projects")).resolves.toBeUndefined();
  expect(await shown()).toBe(3);

  await removeApp(ctx, "projects");
  await installTestApps(ctx);
  await expect(requireOwnModule(ctx, "Projects")).rejects.toThrow("404");
  expect(await shown()).toBe(2);
});
