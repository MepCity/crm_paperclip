// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { SettingsCurrenciesScreen } from "./settings-currencies-screen";
import { currencySettingsProps, dollar } from "./test-props";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(cleanup);

it("asks for the home currency first and stores the one that was chosen", async () => {
  const confirmHome = vi.fn(async () => ({ status: "success" as const }));
  render(<SettingsCurrenciesScreen {...currencySettingsProps({ confirmHome })} />);
  const panel = screen.getByTestId("home-currency-panel");
  expect(panel.textContent).toContain(
    "Do you want to set Turkish Lira - TRY as your home currency? Once you confirm your home currency, you cannot change it later.",
  );
  await userEvent.click(screen.getByRole("button", { name: "Change Home Currency" }));
  const dialog = await screen.findByRole("dialog");
  await userEvent.selectOptions(within(dialog).getByLabelText("Currency"), "EUR");
  await userEvent.click(within(dialog).getByRole("button", { name: "Use this currency" }));
  await waitFor(() => expect(panel.textContent).toContain("Euro - EUR"));
  expect(panel.textContent).toContain("not converted");
  await userEvent.click(screen.getByRole("button", { name: "Yes, Confirm Home Currency" }));
  expect(confirmHome).toHaveBeenCalledWith({
    isoCode: "EUR",
    symbol: "€",
    prefixSymbol: true,
    decimalPlaces: 2,
  });
  await waitFor(() => expect(refresh).toHaveBeenCalled());
});

it("adds a currency and shows what the server refuses", async () => {
  const add = vi
    .fn()
    .mockResolvedValueOnce({
      status: "error",
      message: "Check",
      fieldErrors: { exchangeRate: ["Enter a rate greater than zero."] },
    })
    .mockResolvedValue({ status: "success" });
  render(<SettingsCurrenciesScreen {...currencySettingsProps({ confirmed: true, add })} />);
  await userEvent.click(screen.getByRole("button", { name: "Add Currency" }));
  const dialog = await screen.findByRole("dialog");
  const choice = within(dialog).getByLabelText("Currency");
  expect(within(choice).queryByRole("option", { name: /TRY/ })).toBeNull();
  await userEvent.selectOptions(choice, "USD");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(await within(dialog).findByText("Enter a rate greater than zero.")).toBeTruthy();
  await userEvent.type(within(dialog).getByLabelText("What is 1 USD worth in TRY?"), "42.5");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(add).toHaveBeenLastCalledWith({
    isoCode: "USD",
    symbol: "$",
    prefixSymbol: true,
    decimalPlaces: 2,
    exchangeRate: 42.5,
    isActive: true,
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("lists rates and states, and edits the home currency without a rate", async () => {
  const update = vi.fn(async () => ({ status: "success" as const }));
  render(
    <SettingsCurrenciesScreen
      {...currencySettingsProps({
        confirmed: true,
        others: [{ ...dollar, isActive: false }],
        update,
      })}
    />,
  );
  const row = screen.getByRole("row", { name: /US Dollar/ });
  expect(row.textContent).toContain("1 USD = 42.5 TRY");
  expect(row.textContent).toContain("Inactive");
  expect(row.textContent).toContain("$1,234,567.89");
  await userEvent.click(screen.getByRole("button", { name: "Edit TRY" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).queryByText(/worth/)).toBeNull();
  await userEvent.selectOptions(within(dialog).getByLabelText("Symbol position"), "after");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(update).toHaveBeenCalledWith("TRY", {
    symbol: "TL",
    prefixSymbol: false,
    decimalPlaces: 2,
  });
});

it("links the pages that exist and names the reason for the others", () => {
  render(<SettingsCurrenciesScreen {...currencySettingsProps()} />);
  expect(screen.getByRole("tab", { name: "Company Details" }).getAttribute("href")).toBe(
    "/crm/acme/settings/company-details",
  );
  expect(screen.getByRole("tab", { name: "Fiscal Year" }).getAttribute("href")).toBe(
    "/crm/acme/settings/fiscal-year",
  );
  expect(screen.getByRole("tab", { name: "Domain Mapping" }).title).toContain("not available");
});
