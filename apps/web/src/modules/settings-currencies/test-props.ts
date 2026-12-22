import type { OrganizationCurrency } from "@crm/core/records";
import type { CurrencyActions } from "./port";

const lira: OrganizationCurrency = {
  isoCode: "TRY",
  name: "Turkish Lira - TRY",
  symbol: "TL",
  prefixSymbol: true,
  decimalPlaces: 2,
  exchangeRate: 1,
  isActive: true,
  isBase: true,
};
export const dollar: OrganizationCurrency = {
  ...lira,
  isoCode: "USD",
  name: "US Dollar - USD",
  symbol: "$",
  exchangeRate: 42.5,
  isBase: false,
};
const success = async () => ({ status: "success" as const });

/** Currency settings for tests. */
export function currencySettingsProps(
  options: { confirmed?: boolean; others?: OrganizationCurrency[] } & Partial<CurrencyActions> = {},
) {
  const { confirmed = false, others = [], ...actions } = options;
  return {
    orgSlug: "acme",
    settings: { confirmed, home: lira, currencies: [lira, ...others] },
    actions: { confirmHome: success, add: success, update: success, ...actions },
  };
}
