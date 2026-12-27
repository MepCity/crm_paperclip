import type { TrustedDomain } from "@crm/core/security/domains";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { SupportAccessScreen } from "@/modules/support-access/support-access-screen";
import { TrustedDomainScreen } from "./trusted-domain-screen";

const actions = vi.hoisted(() => ({
  saveTrustedDomainAction: vi.fn(),
  deleteTrustedDomainAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("./actions", () => actions);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const listed: TrustedDomain = {
  id: "d1",
  name: "Kargo",
  domain: "api.example.com",
  description: "",
  updatedAt: "2026-12-01T10:00:00.000Z",
  updatedByName: "Ada",
};

test("saves a new domain, and keeps the dialog open while something is wrong", async () => {
  actions.saveTrustedDomainAction
    .mockResolvedValueOnce({ status: "error", message: "This domain is already listed." })
    .mockResolvedValueOnce({ status: "success" });
  render(<TrustedDomainScreen orgSlug="acme" domains={[]} />);
  expect(screen.getByText("No trusted domains yet.")).toBeTruthy();
  const start = screen.getByRole("region", { name: "Trusted Domain" });
  expect(start.querySelector('svg[aria-hidden="true"]')?.getAttribute("width")).toBe("460");
  expect(within(start).queryByRole("table")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "New Trusted Domain" }));
  const dialog = screen.getByRole("dialog", { name: "New Trusted Domain" });
  const save = within(dialog).getByRole("button", { name: "Save" });
  expect(save).toHaveProperty("disabled", true);
  await userEvent.type(within(dialog).getByLabelText("Name *"), "Cargo");
  await userEvent.type(within(dialog).getByLabelText("Domain *"), "cargo");
  await userEvent.click(save);
  expect(within(dialog).getByRole("alert").textContent).toContain("without a port or path");
  expect(actions.saveTrustedDomainAction).not.toHaveBeenCalled();
  await userEvent.type(within(dialog).getByLabelText("Domain *"), ".example.com");
  await userEvent.click(save);
  expect(await within(dialog).findByText("This domain is already listed.")).toBeTruthy();
  await userEvent.click(save);
  expect(actions.saveTrustedDomainAction).toHaveBeenLastCalledWith("acme", null, {
    name: "Cargo",
    domain: "cargo.example.com",
    description: "",
  });
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("deletes after asking, in Turkish", async () => {
  actions.deleteTrustedDomainAction.mockResolvedValue({ status: "success" });
  render(
    <LanguageProvider language="tr">
      <TrustedDomainScreen orgSlug="acme" domains={[listed]} />
    </LanguageProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Sil: Kargo" }));
  const dialog = screen.getByRole("alertdialog");
  expect(dialog.textContent).toContain("api.example.com");
  await userEvent.click(within(dialog).getByRole("button", { name: "Sil" }));
  expect(actions.deleteTrustedDomainAction).toHaveBeenCalledWith("acme", "d1");
});

test("support access offers nothing to press", () => {
  render(<SupportAccessScreen />);
  expect(screen.getByLabelText("Select duration").closest("fieldset")?.disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Save" }).closest("footer")).toBeTruthy();
});
