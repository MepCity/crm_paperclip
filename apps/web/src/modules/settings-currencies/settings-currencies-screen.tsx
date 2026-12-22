"use client";

import { formatCurrency, formatNumberInput } from "@crm/core/format";
import type { OrganizationCurrency } from "@crm/core/records";
import { HelpCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { useFormat } from "@/lib/format-context";
import { CompanyTabs } from "../settings-company/company-tabs";
import { type CurrencyDraft, CurrencyForm, useCurrencyNames } from "./currency-form";
import type { CurrencyActions, OrganizationCurrencies } from "./port";

type Editing = { mode: "home" | "add" } | { mode: "edit"; currency: OrganizationCurrency };

export function SettingsCurrenciesScreen({
  orgSlug,
  settings,
  actions,
}: {
  orgSlug: string;
  settings: OrganizationCurrencies;
  actions: CurrencyActions;
}) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const format = useFormat();
  const nameOf = useCurrencyNames();
  const router = useRouter();
  const [proposal, setProposal] = useState<OrganizationCurrency>(settings.home);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { confirmed, home, currencies } = settings;
  const taken = useMemo(() => currencies.map((currency) => currency.isoCode), [currencies]);

  async function confirmHome() {
    setPending(true);
    setError(null);
    const { isoCode, symbol, prefixSymbol, decimalPlaces } = proposal;
    try {
      const result = await actions.confirmHome({ isoCode, symbol, prefixSymbol, decimalPlaces });
      if (result.status === "error")
        setError(Object.values(result.fieldErrors ?? {})[0]?.[0] ?? result.message);
      else router.refresh();
    } catch {
      setError(t("settings.saveError"));
    } finally {
      setPending(false);
    }
  }

  async function submit(draft: CurrencyDraft & { exchangeRate: number }) {
    const { isoCode, symbol, prefixSymbol, decimalPlaces, exchangeRate, isActive } = draft;
    const look = { symbol, prefixSymbol, decimalPlaces };
    if (editing?.mode === "home") {
      setProposal({ ...proposal, isoCode, ...look });
      return { status: "success" as const };
    }
    const result =
      editing?.mode === "edit"
        ? await actions.update(
            isoCode,
            editing.currency.isBase ? look : { ...look, exchangeRate, isActive },
          )
        : await actions.add({ isoCode, ...look, exchangeRate, isActive });
    if (result.status === "success") router.refresh();
    return result;
  }

  const base = editing?.mode === "edit" && editing.currency.isBase;
  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs" data-settings-currencies>
      <CompanyTabs orgSlug={orgSlug} active="Currencies" />
      <div className="p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-text">{copy("Currencies")}</h2>
          <button
            type="button"
            data-zcqa="currHelpDoc"
            aria-label={copy("Currencies Help")}
            title={t("settings.notAvailable")}
            disabled
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent-blue opacity-80"
          >
            <HelpCircle className="size-4" aria-hidden="true" />
            <span>{copy("Help")}</span>
          </button>
        </div>

        <aside
          id="cr_content"
          data-zcqa="currFeatureInfo"
          className="mb-8 max-w-4xl text-sm leading-relaxed text-text-muted"
        >
          {copy(
            "This page helps you to define the currency preferences used by your organization. Home currency is the primary transactional currency of your organization. Multiple currencies allow you to handle financial operation across several regions.",
          )}
        </aside>

        {confirmed ? (
          <>
            <div className="mb-3 flex justify-end">
              <Button onPress={() => setEditing({ mode: "add" })}>
                {t("settings.currencies.add")}
              </Button>
            </div>
            <table className="w-full text-left text-md" data-currency-list>
              <thead className="border-b border-border text-sm text-text-muted">
                <tr>
                  <th className="py-2 pr-4 font-normal">{t("settings.currencies.currency")}</th>
                  <th className="py-2 pr-4 font-normal">{t("settings.currencies.symbol")}</th>
                  <th className="py-2 pr-4 font-normal">{t("settings.currencies.format")}</th>
                  <th className="py-2 pr-4 font-normal">{t("settings.currencies.rate")}</th>
                  <th className="py-2 pr-4 font-normal">{t("settings.currencies.status")}</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {currencies.map((currency) => (
                  <tr key={currency.isoCode} className="border-b border-border">
                    <td className="py-3 pr-4">
                      {nameOf(currency.isoCode)}
                      {currency.isBase && (
                        <span className="ml-2 text-sm text-text-muted">
                          {t("settings.currencies.home")}
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-4">{currency.symbol}</td>
                    <td className="py-3 pr-4">
                      {formatCurrency(1234567.891, currency.isoCode, {
                        ...format,
                        currencies: { [currency.isoCode]: currency },
                      })}
                    </td>
                    <td className="py-3 pr-4">
                      {currency.isBase
                        ? "—"
                        : `1 ${currency.isoCode} = ${formatNumberInput(currency.exchangeRate, format)} ${home.isoCode}`}
                    </td>
                    <td className="py-3 pr-4">
                      {t(
                        currency.isActive
                          ? "settings.currencies.active"
                          : "settings.currencies.inactive",
                      )}
                    </td>
                    <td className="py-3 text-right">
                      <Button
                        variant="ghost"
                        aria-label={t("settings.currencies.editOf", { code: currency.isoCode })}
                        onPress={() => setEditing({ mode: "edit", currency })}
                      >
                        {t("common.actions.edit")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-4 max-w-4xl text-sm text-text-muted">
              {t("settings.currencies.recordsHelp")}
            </p>
          </>
        ) : (
          <div
            data-testid="home-currency-panel"
            className="rounded-lg border border-border bg-surface-muted/30 p-6 text-center"
          >
            <p className="mx-auto max-w-none text-md leading-relaxed text-text">
              {t("settings.homeCurrencyQuestion", { currency: nameOf(proposal.isoCode) })}
            </p>
            {proposal.isoCode !== home.isoCode && (
              <p className="mt-3 text-sm text-text-muted">
                {t("settings.currencies.homeChangeHelp", { code: proposal.isoCode })}
              </p>
            )}
            {error && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {error}
              </p>
            )}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button
                variant="secondary"
                isDisabled={pending}
                onPress={() => setEditing({ mode: "home" })}
              >
                {copy("Change Home Currency")}
              </Button>
              <Button isPending={pending} onPress={() => void confirmHome()}>
                {copy("Yes, Confirm Home Currency")}
              </Button>
            </div>
          </div>
        )}
      </div>
      <DialogTrigger isOpen={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <span hidden />
        <Dialog
          title={
            editing?.mode === "home"
              ? copy("Change Home Currency")
              : t(editing?.mode === "edit" ? "settings.currencies.edit" : "settings.currencies.add")
          }
        >
          {editing && (
            <CurrencyForm
              mode={base ? "home" : editing.mode}
              initial={
                editing.mode === "edit"
                  ? editing.currency
                  : editing.mode === "home"
                    ? proposal
                    : null
              }
              fixed={editing.mode === "edit"}
              taken={editing.mode === "add" ? taken : []}
              home={home.isoCode}
              onSubmit={submit}
              onCancel={() => setEditing(null)}
            />
          )}
        </Dialog>
      </DialogTrigger>
    </div>
  );
}
