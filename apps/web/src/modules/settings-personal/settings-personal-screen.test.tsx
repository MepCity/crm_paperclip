// @vitest-environment jsdom
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormatProvider } from "@/lib/format-context";
import { fixturePersonalSettingsPort } from "./fixture-port";
import { SettingsPersonalScreen } from "./settings-personal-screen";

afterEach(cleanup);
const user = { name: "Ada Lovelace", email: "ada@example.test" };

const zones = {
  timeZone: { organization: "Europe/Istanbul", personal: null },
  onSaveTimeZone: async () => ({ status: "success" as const }),
};
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

describe("SettingsPersonalScreen", () => {
  it("names the read-only value buttons in Turkish", async () => {
    const { LanguageProvider } = await import("@/i18n/client-provider");
    render(
      <LanguageProvider language="tr">
        <SettingsPersonalScreen {...zones} user={user} />
      </LanguageProvider>,
    );
    await screen.findByText("Lokalizasyon Bilgisi");
    expect(screen.getByLabelText("E-posta değeri")).toHaveProperty("disabled", true);
  });

  it("renders the seven locale rows from the port", async () => {
    const port = {
      async getPersonalSettings(u: typeof user) {
        const base = await fixturePersonalSettingsPort.getPersonalSettings(u);
        return {
          ...base,
          locale: {
            language: "L1",
            countryLocale: "L2",
            dateFormat: "L3",
            timeFormat: "L4",
            timeZone: "L5",
            distanceUnit: "L6",
            numberFormat: "L7",
          },
        };
      },
    };
    render(<SettingsPersonalScreen {...zones} user={user} port={port} />);
    await screen.findByText("Locale Information");
    for (const l of ["L1", "L2", "L3", "L4", "L5", "L6", "L7"])
      expect(screen.getByText(l)).toBeDefined();
    expect(document.querySelectorAll("[data-locale-row]")).toHaveLength(7);
  });

  it("enables locale editing while keeping unrelated settings inert", async () => {
    render(<SettingsPersonalScreen {...zones} user={user} />);
    await screen.findByText("Locale Information");
    expect(screen.getByRole("tab", { name: "Accessibility" })).toHaveProperty("disabled", true);
    for (const n of ["Edit profile", "Add group"])
      expect(screen.getByRole("button", { name: n })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Edit locale information" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(screen.getByLabelText("Name Format")).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("Sort order")).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("Email value")).toHaveProperty("disabled", true);
    const hideBtn = screen.getByRole("button", { name: /hide details/i });
    expect(hideBtn).toBeDefined();
    const dt = document.querySelector("dt");
    expect(dt?.className).toContain("text-right");
    const avatar = document.querySelector("[aria-hidden].rounded-full.size-20");
    expect(avatar).toBeDefined();
  });

  it("shows the formats in use and saves a personal time zone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ language: "en" })),
    );
    const onSaveTimeZone = vi.fn(async () => ({ status: "success" as const }));
    render(
      <FormatProvider format={formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT)}>
        <SettingsPersonalScreen {...zones} user={user} onSaveTimeZone={onSaveTimeZone} />
      </FormatProvider>,
    );
    await screen.findByText("Locale Information");
    const row = (key: string) =>
      document.querySelector(`[data-locale-row=${key}]`)?.textContent ?? "";
    expect(row("dateFormat")).toBe("DD.MM.YYYY");
    expect(row("numberFormat")).toBe("123.456,789");
    expect(row("timeZone")).toBe("(GMT +3:00) Europe/Istanbul");
    await userEvent.click(screen.getByRole("button", { name: "Edit locale information" }));
    await userEvent.selectOptions(screen.getByLabelText("Time Zone"), "America/New_York");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaveTimeZone).toHaveBeenCalledWith("America/New_York"));
    vi.unstubAllGlobals();
  });
});
