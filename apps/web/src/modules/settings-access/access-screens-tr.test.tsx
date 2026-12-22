import type { ProfileSummary, RoleNode } from "@crm/core/access";
import { standardPermissions } from "@crm/core/access/catalogue";
import { cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { GroupsScreen } from "./groups-screen";
import { ProfileDetailScreen } from "./profile-detail-screen";
import { ProfilesScreen } from "./profiles-screen";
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

const standard: ProfileSummary = {
  id: "p-std",
  name: "Standard",
  description: "",
  kind: "standard",
  memberCount: 2,
  updatedAt: "2026-01-01T00:00:00Z",
  createdByName: null,
  modifiedByName: null,
};

const api = {
  listProfiles: vi.fn(async () => [standard]),
  getProfile: vi.fn(async () => ({ ...standard, permissions: standardPermissions() })),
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

test("profiles list renders in Turkish", async () => {
  tr(<ProfilesScreen orgSlug="acme" />);
  expect(await screen.findByRole("heading", { name: "Profiller" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Profil Adı" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Yeni Profil" })).toBeTruthy();
});

test("profile permissions render in Turkish", async () => {
  tr(<ProfileDetailScreen orgSlug="acme" profileId="p-std" />);
  expect(await screen.findByRole("heading", { name: "Profil: Standard" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Temel İzinler" })).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Müşteri Adayları" })).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Toplu Güncelle" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Kullanıcıları Görüntüle (2)" })).toBeTruthy();
});
