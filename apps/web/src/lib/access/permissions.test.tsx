import type { ClientPermissions } from "@crm/core/access";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it } from "vitest";
import { PermissionsProvider, useModulePermission } from "./permissions";

it("allows nothing in a made module the rights of the person do not list", () => {
  const permissions = {
    modules: { Leads: { view: true }, CustomModule1: { view: true }, Deals: { view: false } },
  } as unknown as ClientPermissions;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <PermissionsProvider permissions={permissions}>{children}</PermissionsProvider>
  );
  const views = (module: string) =>
    renderHook(() => useModulePermission(module, "view"), { wrapper }).result.current;
  expect(["Leads", "CustomModule1", "Deals", "Unlisted", "CustomModule2"].map(views)).toEqual([
    ...[true, true, false, true, false],
  ]);
});
