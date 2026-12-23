import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { apiFetch } from "@/lib/api/client/fetch";
import { PermissionRefresh } from "./permission-refresh";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  usePathname: () => "/crm/acme/tab/Solutions/list",
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("a request the profile refuses re-reads the shell's permissions, once per page", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        { code: "permission_denied", details: {}, message: "permission denied", status: "error" },
        { status: 403 },
      ),
    ),
  );
  render(<PermissionRefresh />);
  await expect(apiFetch("acme", "/crm/v2.2/Solutions")).rejects.toMatchObject({
    code: "permission_denied",
  });
  await expect(apiFetch("acme", "/crm/v2.2/Solutions")).rejects.toBeTruthy();
  expect(refresh).toHaveBeenCalledTimes(1);
});
