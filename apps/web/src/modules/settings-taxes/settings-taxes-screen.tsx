"use client";

import { isAppError, type ValidationError } from "@crm/core/errors";
import type { TaxDefinition } from "@crm/core/records/tax";
import { useEffect, useState } from "react";
import { newRowKey, numberText, parseNumber } from "@/components/records/line-items";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useClientRecordService } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";

type Row = { key: string; name: string; rate: string; stored: boolean };

/** Tax names and rates of the organisation. A name is fixed once saved: documents refer to it. */
export function SettingsTaxesScreen() {
  const t = useUiTranslations();
  const format = useFormat();
  const service = useClientRecordService();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Readonly<Record<string, readonly string[]>>>({});

  const show = (taxes: readonly TaxDefinition[]) =>
    setRows(
      taxes.map((tax) => ({
        key: newRowKey(),
        name: tax.name,
        rate: numberText(tax.percentage, format),
        stored: true,
      })),
    );

  // biome-ignore lint/correctness/useExhaustiveDependencies: loaded once; the notation is fixed
  useEffect(() => {
    let live = true;
    (service.listTaxes?.() ?? Promise.resolve([])).then(
      (taxes) => live && show(taxes),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [service]);

  const edit = (next: Row[]) => {
    setRows(next);
    setErrors({});
  };

  async function save() {
    if (!rows || !service.saveTaxes) return;
    setSaving(true);
    setErrors({});
    try {
      // Text that is not a number is sent as it is, so that the service refuses that row.
      const taxes = rows.map((row) => ({
        name: row.name,
        percentage: (parseNumber(row.rate, format) ?? Number.NaN) as number,
      }));
      show(await service.saveTaxes(taxes));
      toast({ variant: "success", title: t("settings.taxes.saved") });
    } catch (error) {
      if (isAppError(error) && error.code === "validation")
        setErrors((error as ValidationError).fieldErrors);
      else
        toast({
          variant: "danger",
          title: t("settings.taxes.failed"),
          message: isAppError(error) ? error.message : undefined,
        });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="rounded-lg border border-border bg-surface p-6 shadow-xs"
      aria-labelledby="taxes-heading"
    >
      <h2 id="taxes-heading" className="text-xl font-semibold text-text">
        {t("settings.taxes.heading")}
      </h2>
      <p className="mt-2 mb-6 max-w-4xl text-sm leading-relaxed text-text-muted">
        {t("settings.taxes.intro")}
      </p>
      {failed ? (
        <p role="alert">{t("settings.taxes.loadFailed")}</p>
      ) : rows === null ? (
        <p role="status">{t("settings.taxes.loading")}</p>
      ) : (
        <form
          className="max-w-2xl"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <ul className="flex flex-col gap-3">
            {rows.map((row, index) => {
              const nameError = errors[`taxes[${index}].name`]?.join(" ");
              const rateError = errors[`taxes[${index}].percentage`]?.join(" ");
              const patch = (change: Partial<Row>) =>
                edit(rows.map((item) => (item.key === row.key ? { ...item, ...change } : item)));
              return (
                <li key={row.key} className="flex items-start gap-3">
                  <TextField
                    label={t("settings.taxes.name", { n: index + 1 })}
                    value={row.name}
                    isReadOnly={row.stored}
                    isInvalid={Boolean(nameError)}
                    errorMessage={nameError}
                    onChange={(name) => patch({ name })}
                  />
                  <TextField
                    label={t("settings.taxes.rate", { n: index + 1 })}
                    inputMode="decimal"
                    value={row.rate}
                    isInvalid={Boolean(rateError)}
                    errorMessage={rateError}
                    onChange={(rate) => patch({ rate })}
                  />
                  <Button
                    variant="ghost"
                    className="mt-6"
                    aria-label={t("settings.taxes.remove", { n: index + 1 })}
                    onPress={() => edit(rows.filter((item) => item.key !== row.key))}
                  >
                    <Icons.close aria-hidden className="size-4" />
                  </Button>
                </li>
              );
            })}
          </ul>
          {errors.taxes ? (
            <p role="alert" className="mt-3 text-sm text-danger">
              {errors.taxes.join(" ")}
            </p>
          ) : null}
          <div className="mt-6 flex gap-3">
            <Button
              variant="secondary"
              onPress={() =>
                edit([...rows, { key: newRowKey(), name: "", rate: "0", stored: false }])
              }
            >
              {t("settings.taxes.add")}
            </Button>
            <Button type="submit" isPending={saving}>
              {t("common.actions.save")}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
