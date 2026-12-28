import type { ProfileSummary, RoleNode } from "@crm/core/access";
import { standardPermissions } from "@crm/core/access/catalogue";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { DataSharingScreen } from "./data-sharing-screen";
import { FieldPermissionsScreen } from "./field-permissions-screen";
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
  getProfile: vi.fn(async () => ({
    ...standard,
    hasPendingInvitations: false,
    permissions: standardPermissions(),
  })),
  listRoles: vi.fn(async () => roles),
  listGroups: vi.fn(async () => []),
  getModuleDefaults: vi.fn(async () => [{ module: "Leads", level: "public_read" }]),
  listSharingRules: vi.fn(async () => []),
  getFieldPermissions: vi.fn(async () => []),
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

test("roles can collapse and reopen from the organization row or the toolbar", async () => {
  const user = userEvent.setup();
  tr(<RolesScreen orgSlug="acme" orgName="Acme" />);
  const role = await screen.findByRole("link", { name: "CEO" });
  const org = screen.getByRole("button", { name: /Acme/ });
  expect(role.closest('[data-testid="role-tree"]')).toBeTruthy();
  await user.click(org);
  expect(org.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("link", { name: "CEO" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Tümünü Aç" }));
  expect(org.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("link", { name: "CEO" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Tümünü Kapat" }));
  expect(org.getAttribute("aria-expanded")).toBe("false");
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
  expect(await screen.findByRole("heading", { name: "Profil: Standart" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Temel İzinler" })).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Müşteri Adayları" })).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Toplu Güncelle" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Kullanıcıları Görüntüle (2)" })).toBeTruthy();
});

test("offers a replacement for a profile used only by a pending invitation", async () => {
  api.getProfile.mockResolvedValueOnce({
    ...standard,
    id: "p-custom",
    name: "Support",
    kind: "custom",
    memberCount: 0,
    hasPendingInvitations: true,
    permissions: standardPermissions(),
  });
  tr(<ProfileDetailScreen orgSlug="acme" profileId="p-custom" />);
  await userEvent.click(await screen.findByRole("button", { name: "Sil" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Profili sil" }));
  await userEvent.click(dialog.getByRole("button", { name: /Yerine geçecek profil/ }));
  expect(await screen.findByRole("option", { name: "Standart" })).toBeTruthy();
});

test("field permissions render in Turkish", async () => {
  tr(
    <FieldPermissionsScreen
      orgSlug="acme"
      fieldsByModule={{ Leads: [{ apiName: "Company", label: "Company", required: true }] }}
    />,
  );
  expect(await screen.findByRole("heading", { name: "Alan İzinleri" })).toBeTruthy();
  expect(await screen.findByRole("columnheader", { name: "Salt Okunur" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Müşteri Adayları" })).toBeTruthy();
});

test("data sharing settings render in Turkish", async () => {
  tr(<DataSharingScreen orgSlug="acme" />);
  expect(await screen.findByRole("heading", { name: "Veri Paylaşma Ayarları" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Organizasyon Varsayılan İzinleri" })).toBeTruthy();
  expect(screen.getByRole("row", { name: "Müşteri Adayları Ortak (Salt Okunur)" })).toBeTruthy();
});
