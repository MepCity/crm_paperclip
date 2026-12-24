import { LOGO_BYTES } from "@crm/core/tenancy/logo-limit";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { CompanyLogo } from "./company-logo";

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/lib/api/client/fetch", () => ({ apiFetch: mocks.apiFetch }));

const show = (version: string | null, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <CompanyLogo orgSlug="acme" name="Acme" version={version} />
    </LanguageProvider>,
  );
const png = (size = 10) => new File([new Uint8Array(size)], "logo.png", { type: "image/png" });

describe("the company logo in the settings", () => {
  beforeEach(() => mocks.apiFetch.mockResolvedValue({ saved: true }));
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it("is uploaded and shown under an address of its own version", async () => {
    show("7");
    expect(screen.getByAltText("Logo of Acme").getAttribute("src")).toBe(
      "/crm/v2.2/org/logo?org=acme&v=7",
    );
    await userEvent.upload(screen.getByLabelText("Change Company Logo"), png());
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    const [org, path, options] = mocks.apiFetch.mock.calls[0] ?? [];
    expect([org, path, options.method]).toEqual(["acme", "/crm/v2.2/org/logo", "POST"]);
    expect(options.form.get("file").name).toBe("logo.png");
  });

  it("refuses other files and what the server refuses, in Turkish too", async () => {
    show(null, "tr");
    const input = screen.getByLabelText("Şirket Logosunu Değiştir");
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(input, new File(["<svg/>"], "x.svg", { type: "image/svg+xml" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "PNG, JPEG, GIF veya WebP biçiminde bir resim seçin.",
    );
    await user.upload(input, png(LOGO_BYTES + 1));
    expect(screen.getByRole("alert").textContent).toBe("Logo en fazla 1 MB olabilir.");
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    mocks.apiFetch.mockResolvedValue({ refused: { file: ["picture"] } });
    await user.upload(input, png());
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "PNG, JPEG, GIF veya WebP biçiminde bir resim seçin.",
      ),
    );
    mocks.apiFetch.mockResolvedValue({ refused: { file: ["pixels"] } });
    await user.upload(input, png());
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Logo en fazla 4096 × 4096 piksel olabilir.",
      ),
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("is removed only after a question, and only when there is one", async () => {
    const without = show(null);
    await userEvent.click(screen.getByRole("button", { name: "Company logo" }));
    expect(
      (await screen.findByRole("menuitem", { name: "Remove Company Logo" })).getAttribute(
        "aria-disabled",
      ),
    ).toBe("true");
    without.unmount();
    show("7");
    await userEvent.click(screen.getByRole("button", { name: "Company logo" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove Company Logo" }));
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.apiFetch).toHaveBeenCalledWith("acme", "/crm/v2.2/org/logo", { method: "DELETE" });
  });
});
