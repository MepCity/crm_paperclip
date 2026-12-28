import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translator } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { SandboxScreen } from "./sandbox-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

const choices = {
  modules: [{ name: "Leads", parents: [] }],
};

describe("SandboxScreen wording", () => {
  it("uses Kum Havuzu consistently inside the Turkish page while the settings menu stays Korumalı Alan", async () => {
    const tr = translator("tr");
    expect(tr("setup.items.sandbox")).toBe("Korumalı Alan");

    render(
      <LanguageProvider language="tr">
        <SandboxScreen
          orgSlug="sandbox-test"
          userId="u1"
          sandboxes={[]}
          choices={choices}
          members={[{ id: "u1", name: "Test Owner" }]}
          names={{ u1: "Test Owner" }}
          history={[]}
        />
      </LanguageProvider>,
    );

    expect(screen.getByRole("heading", { name: "Kum Havuzu" })).toBeTruthy();
    expect(
      screen.getByText(
        /^Üretim verilerinizi etkilemeden yeni özellikler ve değişiklikleri değerlendirebileceğiniz bir test ortamı\./,
      ),
    ).toBeTruthy();
    const history = screen.getByRole("heading", { name: "Dağıtım Geçmişi" });
    const historySection = history.closest("section");
    const tableFrame = historySection?.querySelector("table")?.parentElement;
    expect(historySection?.classList.contains("border")).toBe(false);
    expect(tableFrame?.classList.contains("border")).toBe(true);
    expect(screen.getByRole("link", { name: "Dağıtım Geçmişi" }).getAttribute("href")).toBe(
      `#${history.closest("section")?.id}`,
    );
    const createButton = screen.getByRole("button", { name: "Yeni Kum Havuzu Oluştur" });
    expect(createButton).toBeTruthy();
    expect(document.body.textContent).not.toContain("Korumalı Alan");

    const user = userEvent.setup();
    await user.click(createButton);
    expect(screen.getByRole("dialog", { name: "Yeni Kum Havuzu Oluştur" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("Korumalı Alan");
  });

  it("keeps Sandbox wording in English", () => {
    render(
      <LanguageProvider language="en">
        <SandboxScreen
          orgSlug="sandbox-test"
          userId="u1"
          sandboxes={[]}
          choices={choices}
          members={[{ id: "u1", name: "Test Owner" }]}
          names={{ u1: "Test Owner" }}
          history={[]}
        />
      </LanguageProvider>,
    );

    expect(screen.getByRole("heading", { name: "Sandbox" })).toBeTruthy();
    expect(
      screen.getByText(
        /^A test environment where you can evaluate new features and changes without affecting your production data\./,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create New Sandbox" })).toBeTruthy();
  });
});
