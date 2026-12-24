import { z } from "zod";
import { type AccessLoader, adminPermitted } from "../../access-gate";
import type {
  CustomizationField,
  CustomizationPatch,
  LayoutDefinition,
} from "../../customization/types";
import { ConflictError, errorText, ForbiddenError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import {
  CURRENCY_FIELD,
  EXCHANGE_RATE_FIELD,
  type OrganizationCurrency,
  PROPOSED_HOME_CURRENCY,
  type StoredCurrency,
  SYSTEM_FIELD_PREFIX,
} from "../currencies";
import { moduleBundleOf, moduleNamesOf } from "./made/store";
import { fixtureSchemaCoordinator } from "./metadata-projection";
import { openRecordStore, readyStore } from "./open-store";
import type { FixtureStore } from "./store";

/** Documents with line items and taxes stay in the home currency. */
const HOME_ONLY_MODULES: ReadonlySet<string> = new Set([
  "Products",
  "Price_Books",
  "Services__s",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
]);

const codes = new Set(Intl.supportedValuesOf("currency"));
const details = {
  symbol: z.string().trim().min(1).max(10),
  prefixSymbol: z.boolean(),
  decimalPlaces: z.int().min(0).max(4),
};
const isoCode = z.string().refine((code) => codes.has(code));
const rate = z.number().positive().max(1_000_000_000);
const homeInput = z.strictObject({ isoCode, ...details });
const addInput = z.strictObject({ isoCode, ...details, exchangeRate: rate, isActive: z.boolean() });
const patchInput = z
  .strictObject({ ...details, exchangeRate: rate, isActive: z.boolean() })
  .partial();
export type HomeCurrencyInput = z.infer<typeof homeInput>;
export type AddCurrencyInput = z.infer<typeof addInput>;
export type CurrencyPatch = z.infer<typeof patchInput>;

const FIELD_TEXTS = {
  isoCode: errorText("currencyUnknown", "Choose a currency."),
  symbol: errorText("currencySymbol", "Enter a symbol of at most 10 characters."),
  exchangeRate: errorText("currencyRate", "Enter a rate greater than zero."),
  decimalPlaces: errorText("currencyDecimals", "Choose between 0 and 4 decimal places."),
} as const;

function parsed<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new ValidationError(
    Object.fromEntries(
      result.error.issues.map((issue) => {
        const name = String(issue.path[0] ?? "currency");
        return [
          name,
          [
            FIELD_TEXTS[name as keyof typeof FIELD_TEXTS] ??
              errorText("invalidChange", "This change is not possible."),
          ],
        ];
      }),
    ),
  );
}

export const currencyName = (code: string) =>
  `${new Intl.DisplayNames(["en"], { type: "currency" }).of(code) ?? code} - ${code}`;

export interface OrganizationCurrencies {
  /** False until an administrator confirms the home currency; it cannot be changed afterwards. */
  confirmed: boolean;
  home: OrganizationCurrency;
  /** The home currency first, the others by code. */
  currencies: readonly OrganizationCurrency[];
}

export function currenciesOf(
  stored: ReadonlyMap<string, OrganizationCurrency>,
): OrganizationCurrencies {
  const home = [...stored.values()].find((currency) => currency.isBase);
  const others = [...stored.values()]
    .filter((currency) => !currency.isBase)
    .sort((a, b) => a.isoCode.localeCompare(b.isoCode));
  return {
    confirmed: home !== undefined,
    home: home ?? PROPOSED_HOME_CURRENCY,
    currencies: [home ?? PROPOSED_HOME_CURRENCY, ...others],
  };
}

async function openStore(ctx: OrgContext, now: () => Date): Promise<FixtureStore> {
  await openRecordStore(ctx, now);
  const store = readyStore(ctx, now);
  if (!store) throw new Error("Organization records are not open.");
  return store;
}

/** Every member's screens need the currencies to show an amount; they hold nothing secret. */
export async function readCurrencies(ctx: OrgContext): Promise<OrganizationCurrencies> {
  return currenciesOf((await openStore(ctx, () => new Date())).currencies);
}

const systemField = (field: Partial<CustomizationField> & { apiName: string }) => ({
  id: `${SYSTEM_FIELD_PREFIX}${field.apiName}`,
  lifecycle: "active" as const,
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
  ...field,
});

/** Both fields follow the first amount of the layout. */
function placed(layout: LayoutDefinition, amounts: ReadonlySet<string>): LayoutDefinition {
  const ids = [CURRENCY_FIELD, EXCHANGE_RATE_FIELD].map((name) => `${SYSTEM_FIELD_PREFIX}${name}`);
  let done = false;
  const after = (list: readonly string[]) => {
    const index = list.findIndex((id) => amounts.has(id));
    return index < 0 ? undefined : [...list.slice(0, index + 1), ...ids, ...list.slice(index + 1)];
  };
  return {
    ...layout,
    sections: layout.sections.map((section) => {
      const column = done
        ? -1
        : section.columns.findIndex((entries) => after(entries) !== undefined);
      if (column < 0) return section;
      done = true;
      return {
        ...section,
        fields: after(section.fields) ?? [...section.fields, ...ids],
        columns: section.columns.map((entries, index) =>
          index === column ? (after(entries) ?? entries) : entries,
        ),
      };
    }),
  };
}

/** Currency settings of one organization (`admin.manageCurrencies`). */
export class CurrencyService {
  constructor(
    private readonly context: OrgContext,
    private readonly access?: AccessLoader,
    private readonly now: () => Date = () => new Date(),
  ) {}

  list(): Promise<OrganizationCurrencies> {
    return readCurrencies(this.context);
  }

  /** Fixes the home currency for good. Amounts already stored are read in it, not converted. */
  async confirmHome(input: unknown): Promise<OrganizationCurrencies> {
    const value = parsed(homeInput, input);
    return this.change((stored) => {
      if (stored.size)
        throw new ConflictError(
          errorText("homeCurrencyFixed", "The home currency is confirmed and cannot be changed."),
        );
      return {
        ...value,
        name: currencyName(value.isoCode),
        exchangeRate: 1,
        isActive: true,
        isBase: true,
      };
    });
  }

  async add(input: unknown): Promise<OrganizationCurrencies> {
    const value = parsed(addInput, input);
    return this.change((stored) => {
      if (![...stored.values()].some((currency) => currency.isBase))
        throw new ValidationError({
          isoCode: [errorText("homeCurrencyFirst", "Confirm the home currency first.")],
        });
      if (stored.has(value.isoCode))
        throw new ValidationError({
          isoCode: [errorText("currencyTaken", "This currency has already been added.")],
        });
      return { ...value, name: currencyName(value.isoCode), isBase: false };
    });
  }

  async update(code: string, input: unknown): Promise<OrganizationCurrencies> {
    const patch = parsed(patchInput, input);
    return this.change((stored) => {
      const current = stored.get(code);
      if (!current)
        throw new ValidationError({
          isoCode: [errorText("currencyUnknown", "Choose a currency.")],
        });
      if (current.isBase && (patch.isActive === false || (patch.exchangeRate ?? 1) !== 1))
        throw new ValidationError({
          isoCode: [
            errorText(
              "homeCurrencyRate",
              "The home currency is always active and its rate is always 1.",
            ),
          ],
        });
      return { ...current, ...patch };
    });
  }

  /** The currency and the fields that offer it are one commit. */
  private async change(
    apply: (stored: ReadonlyMap<string, StoredCurrency>) => OrganizationCurrency,
  ): Promise<OrganizationCurrencies> {
    if (!(await adminPermitted(this.context, "manageCurrencies", this.access)))
      throw new ForbiddenError(undefined, "permission_denied");
    const store = await openStore(this.context, this.now);
    const work = async () => {
      const next = apply(store.currencies);
      const previous = store.currencies.get(next.isoCode);
      const stamp = this.now().toISOString();
      const before = store.currencies;
      store.currencies = new Map(before).set(next.isoCode, {
        ...next,
        createdBy: previous?.createdBy ?? this.context.userId,
        createdTime: previous?.createdTime ?? stamp,
        modifiedBy: this.context.userId,
        modifiedTime: stamp,
      });
      if (store.currencies.size > 1) await this.offer(store, previous !== undefined);
      return currenciesOf(store.currencies);
    };
    return store.startUnit(work) ?? work();
  }

  /**
   * Gives every module with amounts its currency fields and lists all currencies in them.
   * `onlyMissing` serves modules that came after the currencies did; the rest stay as they are.
   */
  private async offer(store: FixtureStore, onlyMissing: boolean): Promise<void> {
    const { orgId } = this.context;
    const { metadata } = store.schema ?? fixtureSchemaCoordinator();
    const { currencies, home } = currenciesOf(store.currencies);
    const picklist = currencies.map(({ isoCode: code }) => ({
      displayValue: code,
      storedValue: code,
    }));
    for (const module of moduleNamesOf(store.made)) {
      const bundle = moduleBundleOf(store.made, module);
      if (
        bundle.childModule ||
        bundle.readOnly ||
        HOME_ONLY_MODULES.has(module) ||
        !metadata.hasModule(module)
      )
        continue;
      const effective = metadata.readEffectiveSync(orgId, module);
      const id = `${SYSTEM_FIELD_PREFIX}${CURRENCY_FIELD}`;
      let patch: CustomizationPatch;
      if (effective.fields.some((field) => field.id === id)) {
        if (onlyMissing) continue;
        patch = { fieldPatches: { [id]: { picklist } } };
      } else {
        const amounts = new Set(
          effective.fields
            .filter((field) => field.dataType === "currency")
            .map((field) => field.id),
        );
        const layout = effective.layouts[0];
        if (!amounts.size || !layout) continue;
        patch = {
          addFields: [
            systemField({
              apiName: CURRENCY_FIELD,
              label: "Currency",
              dataType: "picklist",
              picklist,
              massUpdate: true,
              defaultValue: home.isoCode,
            }),
            systemField({
              apiName: EXCHANGE_RATE_FIELD,
              label: "Exchange Rate",
              dataType: "double",
              readOnly: true,
              views: { view: true, create: false, edit: false, quickCreate: false },
            }),
          ] as readonly CustomizationField[],
          layouts: [placed(layout, amounts)],
        };
      }
      await metadata.applyPatch(orgId, module, effective.revision, patch, {
        actorId: this.context.userId,
        operation: "currency.add",
        targetIds: [id],
        timestamp: this.now().toISOString(),
      });
    }
  }
}
