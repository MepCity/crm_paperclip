// @vitest-environment jsdom
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { SettingsPersonalScreen } from "./settings-personal-screen";
import { personalSettingsProps } from "./test-props";

vi.mock("next/navigation", () => ({
  usePathname: () => "/crm/acme/settings/personal-settings",
  useRouter: () => ({ refresh: vi.fn() }),
}));
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ language: "en" })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const user = {
  name: "Ada Lovelace",
  email: "ada@example.test",
  profile: "Standard",
  role: "Manager",
  organization: "Example",
};
const show = (
  change: Partial<ComponentProps<typeof SettingsPersonalScreen>> = {},
  language: "en" | "tr" = "en",
) =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT)}>
        <SettingsPersonalScreen {...personalSettingsProps()} user={user} {...change} />
      </FormatProvider>
    </LanguageProvider>,
  );
const localeRow = (key: string) =>
  document.querySelector(`[data-locale-row=${key}]`)?.textContent ?? "";

describe("SettingsPersonalScreen", () => {
  it("shows the formats in use", () => {
    show();
    expect(localeRow("dateFormat")).toBe("DD.MM.YYYY");
    expect(localeRow("timeFormat")).toBe("12 Hours");
    expect(localeRow("numberFormat")).toBe("123.456,789");
    expect(localeRow("timeZone")).toBe("(GMT +3:00) Europe/Istanbul");
    expect(document.querySelectorAll("[data-locale-row]")).toHaveLength(7);
    expect(screen.getByRole("link", { name: "Accessibility" })).toBeTruthy();
    expect(localeRow("distanceUnit")).toBe("Miles (mi)");
  });

  it("offers the organization's value first and saves the user's own formats", async () => {
    const saveFormat = vi.fn(async () => ({ status: "success" as const }));
    show({ actions: { ...personalSettingsProps().actions, saveFormat } });
    await userEvent.click(screen.getByRole("button", { name: "Edit locale information" }));
    const date = screen.getByLabelText<HTMLSelectElement>("Date Format");
    expect(date.selectedOptions[0]?.textContent).toBe("Organization default (DD.MM.YYYY)");
    await userEvent.selectOptions(date, "yyyy-MM-dd");
    await userEvent.selectOptions(screen.getByLabelText("Time Format"), "24 Hours");
    await userEvent.selectOptions(screen.getByLabelText("Number Format"), "123,456.789");
    await userEvent.selectOptions(
      screen.getByLabelText("Preferred Unit for Distance"),
      "Kilometers (km)",
    );
    await userEvent.selectOptions(screen.getByLabelText("Time Zone"), "America/New_York");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saveFormat).toHaveBeenCalledWith({
        countryLocale: null,
        timeZone: "America/New_York",
        dateFormat: "yyyy-MM-dd",
        timeFormat: 24,
        numberFormat: "comma-dot",
        distanceUnit: "km",
      }),
    );
  });

  it("fills in the usual formats of a chosen country", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "Edit locale information" }));
    await userEvent.selectOptions(screen.getByLabelText("Country Locale"), "United States");
    expect(screen.getByLabelText<HTMLSelectElement>("Date Format").value).toBe("MM/dd/yyyy");
    expect(screen.getByLabelText<HTMLSelectElement>("Number Format").value).toBe("comma-dot");
  });

  it("keeps the editor open with a message when saving fails", async () => {
    const saveFormat = vi.fn(async () => ({ status: "error" as const, message: "no" }));
    show({ actions: { ...personalSettingsProps().actions, saveFormat } });
    await userEvent.click(screen.getByRole("button", { name: "Edit locale information" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be saved");
    expect(screen.getByLabelText("Date Format")).toBeTruthy();
  });

  it("edits the name and contact details and shows the server's reason at the field", async () => {
    const saveProfile = vi
      .fn()
      .mockResolvedValueOnce({
        status: "error",
        message: "Check the highlighted fields.",
        fieldErrors: { website: ["Enter a valid web address."] },
      })
      .mockResolvedValue({ status: "success" });
    show({ actions: { ...personalSettingsProps().actions, saveProfile } });
    await userEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    await userEvent.type(screen.getByLabelText("Website"), "x");
    await userEvent.type(screen.getByRole("textbox", { name: "Date of Birth" }), "10.12.1985");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a valid web address.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
    expect(saveProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({ firstName: "Ada", website: "x", birthDate: "1985-12-10" }),
    );
  });

  it("links the role and the organization only for people who may open them", () => {
    show();
    expect(screen.queryByRole("link", { name: "Example" })).toBeNull();
    cleanup();
    show({ roleHref: "/roles", organizationHref: "/company" });
    expect(screen.getByRole("link", { name: "Example" }).getAttribute("href")).toBe("/company");
  });

  it("saves the order and the sorting of names at once", async () => {
    const saveNames = vi.fn(async () => ({ status: "success" as const }));
    show({ actions: { ...personalSettingsProps().actions, saveNames } }, "tr");
    const order = screen.getByLabelText<HTMLSelectElement>("Ad Biçimi");
    expect([...order.options].map((option) => option.textContent)).toEqual([
      "Hitap, Adı, Soyadı",
      "Hitap, Soyadı, Adı",
      "Adı, Hitap, Soyadı",
      "Adı, Soyadı, Hitap",
      "Soyadı, Hitap, Adı",
      "Soyadı, Adı, Hitap",
    ]);
    await userEvent.selectOptions(order, "Soyadı, Adı, Hitap");
    expect(saveNames).toHaveBeenLastCalledWith({
      nameOrder: "last-first-salutation",
      nameSort: null,
    });
    await userEvent.selectOptions(screen.getByLabelText("Sıralama düzeni tercihi"), "Soyadı, Adı");
    expect(saveNames).toHaveBeenLastCalledWith({
      nameOrder: "last-first-salutation",
      nameSort: "last-first",
    });
  });

  it("speaks Turkish", async () => {
    show({}, "tr");
    expect(screen.getByRole("region", { name: "Lokalizasyon Bilgisi" })).toBeTruthy();
    expect(localeRow("countryLocale")).toBe("Seçilmedi");
  });
});
