// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const notFoundMock = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("@crm/core/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@crm/core/access")>()),
  getAccessSnapshot: vi.fn(async () => ({ profileKind: "administrator" })),
}));
vi.mock("@crm/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@crm/core")>()),
  listMembers: vi.fn(async () => []),
}));
vi.mock("@crm/core/apps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@crm/core/apps")>()),
  closedFields: vi.fn(async () => new Set()),
}));
vi.mock("@crm/core/compliance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@crm/core/compliance")>()),
  healthSettings: vi.fn(async () => ({ enabled: false })),
}));
vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/components/shell/page-title", () => ({
  PageTitle: () => null,
}));

vi.mock("@/lib/session", () => ({
  requireOrgContext: vi.fn().mockResolvedValue({
    orgId: "org-test",
    userId: "user-test",
    membership: { role: "admin" },
  }),
}));

import ModuleFieldsPage from "@/app/crm/[orgSlug]/settings/modules/[module]/fields/page";
import ModuleLayoutsPage from "@/app/crm/[orgSlug]/settings/modules/[module]/layouts/page";
import { SETTINGS_MODULES } from "./fields-model";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const searchParams = Promise.resolve({});

describe("ModuleFieldsPage and ModuleLayoutsPage", () => {
  it("renders Fields page for Leads, Contacts, Accounts, and Deals from fixture metadata", async () => {
    const expectedFieldByModule: Record<string, string> = {
      Leads: "Lead Status",
      Contacts: "Department",
      Accounts: "Account Name",
      Deals: "Amount",
    };
    for (const mod of ["Leads", "Contacts", "Accounts", "Deals"]) {
      const pageEl = await ModuleFieldsPage({
        params: Promise.resolve({ orgSlug: "test-org", module: mod }),
        searchParams,
      });
      const { unmount } = render(pageEl);
      expect(screen.getByRole("heading", { name: mod })).toBeDefined();
      expect(screen.getByRole("tab", { name: "Fields" })).toBeDefined();
      expect(screen.getByRole("complementary").closest(".settings-module-frame")).toBe(
        screen.getByRole("heading", { name: mod }).closest(".settings-module-frame"),
      );
      expect(screen.getByRole("cell", { name: expectedFieldByModule[mod] })).toBeDefined();
      unmount();
    }
  });

  it("starts with the field a link names, and shows the others again", async () => {
    render(
      await ModuleFieldsPage({
        params: Promise.resolve({ orgSlug: "test-org", module: "Deals" }),
        searchParams: Promise.resolve({ field: "Account_Name" }),
      }),
    );
    const search = screen.getByRole("searchbox", { name: "Search Fields or Data Types" });
    expect(search).toHaveProperty("value", "Account Name");
    expect(screen.queryByRole("cell", { name: "Amount" })).toBeNull();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("cell", { name: "Amount" })).toBeDefined();
  });

  it("opens the fields and layout of every module with an editor", async () => {
    for (const mod of Object.values(SETTINGS_MODULES)) {
      const params = Promise.resolve({ orgSlug: "test-org", module: mod });
      const fields = render(await ModuleFieldsPage({ params, searchParams }));
      const button = screen.getByRole("button", { name: "Create and Edit Fields" });
      expect(button, mod).toHaveProperty("disabled", false);
      fields.unmount();
      const layouts = render(await ModuleLayoutsPage({ params, searchParams }));
      expect(screen.getByRole("button", { name: "Customize Layout" }), mod).toBeDefined();
      layouts.unmount();
    }
  });

  it("throws notFound for unsupported modules on Fields page", async () => {
    for (const mod of ["Attachments", "Meetings", "Unknown", "custom_module"]) {
      await expect(
        ModuleFieldsPage({
          params: Promise.resolve({ orgSlug: "test-org", module: mod }),
          searchParams,
        }),
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(notFoundMock).toHaveBeenCalled();
    }
  });

  it("renders Layouts page for Leads, Contacts, Accounts, and Deals", async () => {
    for (const mod of ["Leads", "Contacts", "Accounts", "Deals"]) {
      const pageEl = await ModuleLayoutsPage({
        params: Promise.resolve({ orgSlug: "test-org", module: mod }),
        searchParams,
      });
      const { unmount } = render(pageEl);
      expect(screen.getByRole("heading", { name: mod })).toBeDefined();
      expect(screen.getByRole("tab", { name: "Layouts" })).toBeDefined();
      unmount();
    }
  });

  it("throws notFound for unsupported modules on Layouts page", async () => {
    for (const mod of ["Attachments", "Meetings", "Unknown", "invalid"]) {
      await expect(
        ModuleLayoutsPage({
          params: Promise.resolve({ orgSlug: "test-org", module: mod }),
          searchParams,
        }),
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(notFoundMock).toHaveBeenCalled();
    }
  });
});
