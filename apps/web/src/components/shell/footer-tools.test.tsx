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
  delete document.documentElement.dataset.textSize;
  delete document.documentElement.dataset.contrast;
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
  it("changes text size, contrast and the switches, and leads to all settings", async () => {
    vi.stubGlobal("fetch", async () => Response.json(STANDARD));
    const user = userEvent.setup();
    render(<Footer />);
    await user.click(screen.getByRole("button", { name: "Accessibility" }));
    await user.click(await screen.findByRole("radio", { name: "Largest" }));
    await user.click(screen.getByRole("radio", { name: "High contrast" }));
    await user.click(screen.getByRole("switch", { name: "Keyboard shortcuts" }));
    expect(document.documentElement.dataset.textSize).toBe("largest");
    expect(document.documentElement.dataset.contrast).toBe("high");
    expect(
      screen.getByRole<HTMLInputElement>("switch", { name: "Keyboard shortcuts" }).checked,
    ).toBe(true);
    expect(screen.getByRole("link", { name: "More settings" }).getAttribute("href")).toBe(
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
