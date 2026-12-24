import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DisplayProvider } from "@/components/display/display-provider";
import { STANDARD } from "@/lib/display/model";
import { render } from "@/test/render";
import { AccessibilityButton, HelpButton } from "./footer-tools";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/crm/acme" }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Footer() {
  return (
    <DisplayProvider
      userId="user-1"
      initial={STANDARD}
      words={{ on: "On", off: "Off", required: "Required" }}
    >
      <AccessibilityButton orgSlug="acme" />
      <HelpButton />
    </DisplayProvider>
  );
}

describe("footer tools", () => {
  it("offers the switches of the reference and leads to all settings", async () => {
    vi.stubGlobal("fetch", async () => Response.json(STANDARD));
    const user = userEvent.setup();
    render(<Footer />);
    await user.click(screen.getByRole("button", { name: "Accessibility" }));
    await screen.findByRole("dialog", { name: "Accessibility Shortcut" });
    await user.click(screen.getByRole("switch", { name: "Keyboard Shortcuts" }));
    expect(
      screen
        .getAllByRole<HTMLInputElement>("switch")
        .map((one) => [one.labels?.[0]?.textContent, one.disabled]),
    ).toEqual([
      ["Form Display Modes", false],
      ["Flash Screen for Notifications", false],
      ["ARIA Landmark", false],
      ["Keyboard Shortcuts", false],
      ["Zia Voice Assistant", true],
      ["Reading Focus", false],
    ]);
    expect(
      screen.getByRole<HTMLInputElement>("switch", { name: "Keyboard Shortcuts" }).checked,
    ).toBe(true);
    expect(screen.getByRole("link", { name: "Additional Settings" }).getAttribute("href")).toBe(
      "/crm/acme/settings/accessibility",
    );
  });

  it("Help opens the keyboard help", async () => {
    const user = userEvent.setup();
    render(<Footer />);
    await user.click(screen.getByRole("button", { name: "Help" }));
    const dialog = await screen.findByTestId("help-dialog");
    expect(dialog.textContent).toContain("Keyboard use");
    expect(dialog.textContent).toContain("Close the open menu, dialog or field editor.");
  });
});
