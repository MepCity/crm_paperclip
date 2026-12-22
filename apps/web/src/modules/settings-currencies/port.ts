import type {
  AddCurrencyInput,
  CurrencyPatch,
  HomeCurrencyInput,
  OrganizationCurrencies,
} from "@crm/core/records/currency-service";
import type { ActionState } from "@/lib/action";

export type { AddCurrencyInput, CurrencyPatch, HomeCurrencyInput, OrganizationCurrencies };

export interface CurrencyActions {
  confirmHome(input: HomeCurrencyInput): Promise<ActionState>;
  add(input: AddCurrencyInput): Promise<ActionState>;
  update(isoCode: string, input: CurrencyPatch): Promise<ActionState>;
}
