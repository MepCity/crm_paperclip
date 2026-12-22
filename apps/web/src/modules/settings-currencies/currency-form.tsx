"use client";

import { formatCurrency } from "@crm/core/format";
import { currencyDecimals } from "@crm/core/records";
import { type FormEvent, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { TextField } from "@/components/ui/text-field";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { useFormat } from "@/lib/format-context";

const controlClass = "w-full rounded border border-control-border bg-surface px-3 py-2 text-md";
const SAMPLE = 1234567.891;

export interface CurrencyDraft {
  isoCode: string;
  symbol: string;
  prefixSymbol: boolean;
  decimalPlaces: number;
  exchangeRate: DecimalValue;
  isActive: boolean;
}

/** The sign people know the currency by in the interface language, such as `$` or `₺`. */
export function currencySign(isoCode: string, language: string): string {
  try {
    const parts = new Intl.NumberFormat(language, {
      style: "currency",
      currency: isoCode,
      currencyDisplay: "narrowSymbol",
    }).formatToParts(1);
    return parts.find((part) => part.type === "currency")?.value ?? isoCode;
  } catch {
    return isoCode;
  }
}

export function useCurrencyNames(): (isoCode: string) => string {
  const language = useUiLanguage();
  return useMemo(() => {
    const names = new Intl.DisplayNames([language], { type: "currency" });
    return (isoCode) => `${names.of(isoCode) ?? isoCode} - ${isoCode}`;
  }, [language]);
}

export function CurrencyForm({
  initial,
  taken,
  home,
  mode,
  fixed,
  onSubmit,
  onCancel,
}: {
  initial: CurrencyDraft | null;
  taken: readonly string[];
  /** ISO code the rate is stated in. */
  home: string;
  /** An existing currency keeps its code. */
  fixed: boolean;
  /** The home currency has no rate and is always active. */
  mode: "home" | "add" | "edit";
  onSubmit(draft: CurrencyDraft & { exchangeRate: number }): Promise<ActionState>;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const format = useFormat();
  const nameOf = useCurrencyNames();
  const [draft, storeDraft] = useState<CurrencyDraft>(
    initial ?? {
      isoCode: "",
      symbol: "",
      prefixSymbol: true,
      decimalPlaces: 2,
      exchangeRate: null,
      isActive: true,
    },
  );
  const [state, setState] = useState<ActionState>({ status: "idle" });
  /** An answer about the previous values would also keep the form from being sent again. */
  const setDraft = (next: CurrencyDraft) => {
    storeDraft(next);
    if (state.status === "error") setState({ status: "idle" });
  };
  const [pending, setPending] = useState(false);
  const options = useMemo(
    () =>
      Intl.supportedValuesOf("currency")
        .filter((code) => !taken.includes(code))
        .map((code) => ({ code, name: nameOf(code) }))
        .sort((a, b) => a.name.localeCompare(b.name, language)),
    [taken, nameOf, language],
  );
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const isHome = mode === "home";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      const { exchangeRate } = draft;
      const result = await onSubmit({
        ...draft,
        exchangeRate: isHome ? 1 : typeof exchangeRate === "number" ? exchangeRate : 0,
      });
      setState(result);
      if (result.status === "success") onCancel();
    } catch {
      setState({ status: "error", message: t("settings.saveError") });
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="flex flex-col gap-4 text-sm" onSubmit={(event) => void submit(event)}>
      {fixed ? (
        <p className="font-semibold">{nameOf(draft.isoCode)}</p>
      ) : (
        <label className="flex flex-col gap-1">
          {t("settings.currencies.currency")}
          <select
            className={controlClass}
            value={draft.isoCode}
            required
            onChange={({ target: { value: isoCode } }) =>
              setDraft({
                ...draft,
                isoCode,
                symbol: isoCode ? currencySign(isoCode, language) : "",
                decimalPlaces: isoCode ? currencyDecimals(isoCode) : 2,
              })
            }
          >
            <option value="">{t("settings.currencies.choose")}</option>
            {options.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
          {errors?.isoCode && <span className="text-danger">{errors.isoCode[0]}</span>}
        </label>
      )}
      <TextField
        label={t("settings.currencies.symbol")}
        value={draft.symbol}
        maxLength={10}
        isRequired
        onChange={(symbol) => setDraft({ ...draft, symbol })}
        errorMessage={errors?.symbol?.[0]}
        isInvalid={Boolean(errors?.symbol)}
      />
      <label className="flex flex-col gap-1">
        {t("settings.currencies.placement")}
        <select
          className={controlClass}
          value={draft.prefixSymbol ? "before" : "after"}
          onChange={(event) =>
            setDraft({ ...draft, prefixSymbol: event.target.value === "before" })
          }
        >
          <option value="before">{t("settings.currencies.before")}</option>
          <option value="after">{t("settings.currencies.after")}</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        {t("settings.currencies.decimals")}
        <select
          className={controlClass}
          value={draft.decimalPlaces}
          onChange={(event) => setDraft({ ...draft, decimalPlaces: Number(event.target.value) })}
        >
          {[0, 1, 2, 3, 4].map((count) => (
            <option key={count} value={count}>
              {count}
            </option>
          ))}
        </select>
      </label>
      {draft.isoCode && (
        <p className="text-text-muted" data-currency-sample>
          {t("settings.currencies.sample", {
            amount: formatCurrency(SAMPLE, draft.isoCode, {
              ...format,
              currencies: { [draft.isoCode]: { ...draft, exchangeRate: 1 } },
            }),
          })}
        </p>
      )}
      {!isHome && (
        <>
          <DecimalField
            label={t("settings.currencies.rateOf", { code: draft.isoCode || "…", home })}
            value={draft.exchangeRate}
            maximumFractionDigits={9}
            onChange={(exchangeRate) => setDraft({ ...draft, exchangeRate })}
            errorMessage={errors?.exchangeRate?.[0]}
            isInvalid={Boolean(errors?.exchangeRate)}
          />
          <p className="text-text-muted">{t("settings.currencies.rateHelp")}</p>
          <Checkbox
            label={t("settings.currencies.active")}
            isSelected={draft.isActive}
            onChange={(isActive) => setDraft({ ...draft, isActive })}
          />
        </>
      )}
      {state.status === "error" && !errors && <p role="alert">{state.message}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onPress={onCancel} isDisabled={pending}>
          {t("common.actions.cancel")}
        </Button>
        <Button type="submit" isPending={pending} isDisabled={!draft.isoCode}>
          {isHome && !fixed ? t("settings.currencies.use") : t("common.actions.save")}
        </Button>
      </div>
    </form>
  );
}
