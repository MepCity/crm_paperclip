import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { PreferenceProvider } from "@/lib/preferences";
import { render } from "@/test/render";
import { AccessibilityApplier, AccessibilityButton, HelpButton } from "./footer-tools";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  delete document.documentElement.dataset.textSize;
  delete document.documentElement.dataset.contrast;
});

function Footer() {
  return (
    <PreferenceProvider orgSlug="acme" userId="user-1">
      <AccessibilityApplier />
      <AccessibilityButton />
      <HelpButton />
    </PreferenceProvider>
  );
}

describe("footer tools", () => {
  it("stores text size and contrast for the user and applies them to the page", async () => {
    const user = userEvent.setup();
    render(<Footer />);
    await user.click(screen.getByRole("button", { name: "Accessibility" }));
    await user.click(await screen.findByRole("radio", { name: "Larger" }));
    await user.click(screen.getByRole("radio", { name: "High contrast" }));
    expect(document.documentElement.dataset.textSize).toBe("larger");
    expect(document.documentElement.dataset.contrast).toBe("high");
    expect(window.localStorage.getItem("crm:pref:acme:user-1:accessibility:text-size")).toBe(
      '"larger"',
    );
    cleanup();
    delete document.documentElement.dataset.textSize;
    render(<Footer />);
    expect(document.documentElement.dataset.textSize).toBe("larger");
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
