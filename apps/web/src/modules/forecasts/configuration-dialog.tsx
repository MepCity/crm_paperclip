"use client";

import {
  type ForecastEffect,
  type ForecastMeasure,
  type ForecastSettings,
  type ForecastSettingsInput,
  isCustomCategory,
  NO_EFFECT,
  OPEN_CATEGORIES,
  type OpenCategory,
  openCategories,
  REVENUE_FIELDS,
} from "@crm/core/forecasts/model";
import type { FiscalYearSettings } from "@crm/core/format";
import type { SplitKind } from "@crm/core/records/deal-team";
import { useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { monthName } from "@/lib/fiscal-labels";
import type { ForecastActions } from "./port";
import { Refusal } from "./refusal";
import { useForecastAction } from "./use-forecast-action";

export interface ConfigurationProps {
  orgSlug: string;
  settings: ForecastSettings | null;
  /** Open stages with the category each has of its own. */
  stages: readonly { value: string; label: string; category: OpenCategory }[];
  fiscal: { settings: FiscalYearSettings; updatedBy: string | null };
  /** Whether there are territories to forecast by. */
  byTerritory: boolean;
  /** Whether managers instead of roles decide who is below whom. */
  byManager?: boolean;
  /** The deal splits that are on. */
  splits: readonly SplitKind[];
  actions: Pick<ForecastActions, "previewSettings" | "saveSettings">;
}

const FIELD_LABELS = { Amount: "Amount", Expected_Revenue: "Expected Revenue" } as const;

export function ConfigurationDialog({
  orgSlug,
  settings,
  stages,
  fiscal,
  byTerritory,
  byManager = false,
  splits,
  actions,
  onClose,
}: ConfigurationProps & { onClose(): void }) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const adapter = useMetadataDisplayAdapter();
  const titleId = useId();
  const fieldId = useId();
  const [draft, setDraft] = useState<ForecastSettingsInput>(() =>
    settings
      ? {
          model: settings.model,
          hierarchy: settings.hierarchy ?? "roles",
          split: settings.split ?? "none",
          revenueField: settings.revenueField,
          quantity: settings.quantity,
          categories: settings.categories,
          stages: settings.stages,
        }
      : {
          model: "top_down",
          hierarchy: "roles",
          split: "none",
          revenueField: null,
          quantity: false,
          categories: {},
          stages: {},
        },
  );
  const [effect, setEffect] = useState<ForecastEffect | null>(null);
  const { pending, failure, run, clear } = useForecastAction();
  const update = (patch: Partial<ForecastSettingsInput>) => {
    clear();
    setDraft({ ...draft, ...patch });
  };
  const named = (id: OpenCategory) => draft.categories[id]?.trim() || t(`forecasts.category.${id}`);
  // A new category is there as soon as it is added, also before it has a name.
  const shown = OPEN_CATEGORIES.filter(
    (id) => !isCustomCategory(id) || draft.categories[id] !== undefined,
  );
  const free = OPEN_CATEGORIES.find((id) => !shown.includes(id));
  const cleaned = (): ForecastSettingsInput => {
    const categories = Object.fromEntries(
      Object.entries(draft.categories).flatMap(([id, name]) =>
        name.trim() || isCustomCategory(id as OpenCategory)
          ? [[id, name.trim() || t(`forecasts.category.${id as OpenCategory}`)]]
          : [],
      ),
    ) as ForecastSettingsInput["categories"];
    const available = openCategories(categories);
    return {
      ...draft,
      categories,
      stages: Object.fromEntries(
        Object.entries(draft.stages).filter(([, category]) => available.includes(category)),
      ),
    };
  };

  async function store(agreed: ForecastEffect) {
    const saved = await run(() => actions.saveSettings(cleaned(), agreed));
    setEffect(null);
    if (saved !== false) onClose();
  }
  async function save() {
    const found = await run(() => actions.previewSettings(cleaned()));
    if (!found) return;
    if (found.deleted || found.archived) setEffect(found);
    else await store(NO_EFFECT);
  }
  const type = (measure: ForecastMeasure, on: boolean) =>
    update(measure === "revenue" ? { revenueField: on ? "Amount" : null } : { quantity: on });

  return (
    <>
      <TopAlignedModal
        isOpen
        aria-labelledby={titleId}
        onOpenChange={(open) => !open && !pending && onClose()}
        panelStyle={{ width: "min(760px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
      >
        <form
          className="space-y-5 p-6"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h2 id={titleId} className="text-xl font-semibold">
            {t("forecasts.configuration")}
          </h2>
          <RadioGroup
            label={t("forecasts.model")}
            description={t(`forecasts.modelHelp.${draft.model}`)}
            value={draft.model}
            onChange={(model) =>
              update({ model: model === "bottom_up" ? "bottom_up" : "top_down" })
            }
            options={(["top_down", "bottom_up"] as const).map((value) => ({
              value,
              label: t(`forecasts.models.${value}`),
            }))}
          />
          <RadioGroup
            label={t("forecasts.hierarchy")}
            orientation="horizontal"
            description={byTerritory ? undefined : t("forecasts.noTerritories")}
            value={draft.hierarchy ?? "roles"}
            onChange={(hierarchy) =>
              update({ hierarchy: hierarchy === "territories" ? "territories" : "roles" })
            }
            options={[
              { value: "roles", label: t(byManager ? "forecasts.managers" : "forecasts.roles") },
              {
                value: "territories",
                label: t("forecasts.territory"),
                isDisabled: !byTerritory,
              },
            ]}
          />
          <fieldset className="space-y-2">
            <legend className="mb-1">{t("forecasts.enable")}</legend>
            <Checkbox
              label={t("forecasts.measure.revenue")}
              isSelected={draft.revenueField !== null}
              onChange={(on) => type("revenue", on)}
            />
            {draft.revenueField !== null && (
              <p className="flex items-center gap-2 pl-6">
                <label htmlFor={fieldId}>{t("forecasts.field")}</label>
                <select
                  id={fieldId}
                  className={controlClass}
                  value={draft.revenueField}
                  onChange={(event) =>
                    update({
                      revenueField:
                        REVENUE_FIELDS.find((name) => name === event.target.value) ?? "Amount",
                    })
                  }
                >
                  {REVENUE_FIELDS.map((name) => (
                    <option key={name} value={name}>
                      {adapter.getFieldLabel("Deals", { apiName: name, label: FIELD_LABELS[name] })}
                    </option>
                  ))}
                </select>
              </p>
            )}
            {draft.revenueField !== null && (
              <RadioGroup
                label={t("forecasts.split")}
                orientation="horizontal"
                description={t(
                  splits.length
                    ? `forecasts.splitHelp.${draft.split ?? "none"}`
                    : "forecasts.noSplits",
                )}
                value={draft.split ?? "none"}
                onChange={(split) =>
                  update({ split: split === "revenue" || split === "overlay" ? split : "none" })
                }
                options={(["none", "revenue", "overlay"] as const).map((value) => ({
                  value,
                  label: t(`forecasts.splits.${value}`),
                  isDisabled: value !== "none" && !splits.includes(value),
                }))}
              />
            )}
            <Checkbox
              label={t("forecasts.measure.quantity")}
              isSelected={draft.quantity}
              onChange={(on) => type("quantity", on)}
            />
            {draft.quantity && (
              <p className="pl-6">
                {t("forecasts.field")}: {t("forecasts.dealCount")}
              </p>
            )}
          </fieldset>
          <section aria-label={t("forecasts.fiscalYear")} className="rounded-md bg-bg p-4">
            <h3 className="font-semibold">{t("forecasts.fiscalYear")}</h3>
            <p>
              {[
                t(`settings.fiscalYear.${fiscal.settings.kind}`),
                ...(fiscal.settings.kind === "custom" ? [fiscal.settings.format] : []),
                `${t("settings.fiscalYear.begins")}: ${fiscal.settings.kind === "custom" ? `${fiscal.settings.startDay} ` : ""}${monthName(fiscal.settings.startMonth, language)}`,
                `${t("settings.fiscalYear.setBy")}: ${fiscal.updatedBy ?? "-"}`,
              ].join(" · ")}
            </p>
            <Link href={`/crm/${orgSlug}/settings/fiscal-year`}>
              {t("forecasts.manageFiscalYear")}
            </Link>
          </section>
          <section aria-label={t("forecasts.categories")} className="space-y-3">
            <h3 className="font-semibold">{t("forecasts.categories")}</h3>
            <p className="text-sm text-text-muted">{t("forecasts.categoriesHelp")}</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {shown.map((id) => (
                <li key={id} className="flex items-end gap-2">
                  <TextField
                    label={t("forecasts.categoryName", {
                      category: t(`forecasts.category.${id}`),
                    })}
                    maxLength={50}
                    placeholder={t(`forecasts.category.${id}`)}
                    value={draft.categories[id] ?? ""}
                    onChange={(name) => update({ categories: { ...draft.categories, [id]: name } })}
                  />
                  {isCustomCategory(id) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onPress={() => {
                        const { [id]: _, ...categories } = draft.categories;
                        update({ categories });
                      }}
                    >
                      {t("forecasts.removeCategory", { category: named(id) })}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {free && (
              <Button
                variant="secondary"
                size="sm"
                onPress={() => update({ categories: { ...draft.categories, [free]: "" } })}
              >
                {t("forecasts.addCategory")}
              </Button>
            )}
            <table className="w-full text-left text-md">
              <tbody>
                {stages.map((stage) => {
                  const name = adapter.getPicklistOptionLabel("Deals", "Stage", {
                    storedValue: stage.value,
                    displayValue: stage.label,
                  });
                  // A stage in a custom category that is gone counts as open pipeline.
                  const chosen = draft.stages[stage.value] ?? stage.category;
                  return (
                    <tr key={stage.value} className="border-t border-border">
                      <th scope="row" className="py-2 font-normal">
                        {name}
                      </th>
                      <td className="py-2 text-right">
                        <select
                          className={controlClass}
                          aria-label={t("forecasts.categoryOf", { stage: name })}
                          value={shown.includes(chosen) ? chosen : "pipeline"}
                          onChange={(event) =>
                            update({
                              stages: {
                                ...draft.stages,
                                [stage.value]: event.target.value as OpenCategory,
                              },
                            })
                          }
                        >
                          {shown.map((id) => (
                            <option key={id} value={id}>
                              {named(id)}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <Refusal failure={failure} />
          <footer className="flex justify-end gap-3">
            <Button variant="secondary" isDisabled={pending} onPress={onClose}>
              {t("common.actions.cancel")}
            </Button>
            <Button type="submit" isPending={pending}>
              {t("common.actions.save")}
            </Button>
          </footer>
        </form>
      </TopAlignedModal>
      {effect && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("forecasts.effectTitle")}
          message={[
            ...(effect.deleted ? [t("forecasts.effectDeleted", { count: effect.deleted })] : []),
            ...(effect.archived ? [t("forecasts.effectArchived", { count: effect.archived })] : []),
          ].join(" ")}
          confirmLabel={t("forecasts.effectConfirm")}
          cancelLabel={t("common.actions.cancel")}
          busy={pending}
          onOpenChange={(open) => !open && setEffect(null)}
          onConfirm={() => store(effect)}
        />
      )}
    </>
  );
}
