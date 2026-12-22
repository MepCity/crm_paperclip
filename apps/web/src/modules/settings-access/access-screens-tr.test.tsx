import type { RoleNode } from "@crm/core/access";
import { cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { GroupsScreen } from "./groups-screen";
import { RolesScreen } from "./roles-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/crm/acme/settings/roles",
}));

const roles: RoleNode[] = [
  {
    id: "r-ceo",
    name: "CEO",
    description: "",
    parentRoleId: null,
    shareWithPeers: false,
    memberCount: 1,
  },
];

const api = {
  listRoles: vi.fn(async () => roles),
  listGroups: vi.fn(async () => []),
  listMembers: vi.fn(async () => []),
};

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  createAccessClient: () => api,
}));

afterEach(cleanup);

function tr(children: ReactNode) {
  return render(<LanguageProvider language="tr">{children}</LanguageProvider>);
}

test("roles page renders in Turkish", async () => {
  tr(<RolesScreen orgSlug="acme" orgName="Acme" />);
  expect(await screen.findByRole("heading", { name: "Roller" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Tümünü Aç" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Yeni Rol" })).toBeTruthy();
});

test("groups page renders its empty state in Turkish", async () => {
  tr(<GroupsScreen orgSlug="acme" />);
  expect(await screen.findByText("Hiç Grup oluşturulmamış")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Grup Oluştur" })).toBeTruthy();
});
