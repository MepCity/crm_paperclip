"use client";

import { STAGE_FORECAST } from "@crm/core/forecasts/model";
import { forecastCategoriesOf, STAGE_CATEGORIES } from "@crm/core/records/pipelines";
import { X } from "lucide-react";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { MoveButtons, moved, PipelineModal, useChange, usePipelineText } from "./parts";
import type { PipelineActions, PipelineSettings } from "./port";

const CATEGORY_KEYS = { Open: "open", "Closed Won": "won", "Closed Lost": "lost" } as const;
const FORECAST_KEYS = Object.fromEntries(
  Object.entries(STAGE_FORECAST).map(([key, name]) => [name, key]),
);
type Category = (typeof STAGE_CATEGORIES)[number];
interface Row {
  key: string;
  value?: string;
  label: string;
  /** As typed. */
  probability: string;
  category: Category;
  forecastCategory: string;
  deals: number;
}
const blank = (key: string): Row => ({
  key,
  label: "",
  probability: "",
  category: "Open",
  forecastCategory: "Pipeline",
  deals: 0,
});
const isBlank = ({ value, label, probability }: Row) => !value && !label.trim() && !probability;
const signature = (rows: readonly Row[]) =>
  JSON.stringify(rows.filter((row) => !isBlank(row)).map(({ key: _, deals: __, ...row }) => row));
const isWhole = (probability: string) =>
  /^\d{1,3}$/.test(probability.trim()) && Number(probability) <= 100;

/** Every stage of deals with its probability and categories; an empty row waits for a new one. */
export function StagesDialog({
  settings,
  categories,
  save,
  onClose,
}: {
  settings: PipelineSettings;
  /** Names of forecast categories by id; a custom one without a name is not offered. */
  categories: Readonly<Record<string, string | undefined>>;
  save: PipelineActions["saveStages"];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const text = usePipelineText();
  const { busy, error, run, clear } = useChange();
  const [first] = useState<Row[]>(() =>
    settings.stages.map((stage) => ({
      key: stage.value,
      value: stage.value,
      label: stage.label,
      probability: String(stage.probability),
      category: stage.category,
      forecastCategory: stage.forecastCategory,
      deals: stage.deals,
    })),
  );
  const [rows, setRows] = useState<Row[]>(() => [...first, blank("new-0")]);
  const [count, setCount] = useState(1);
  const filled = rows.filter((row) => !isBlank(row));

  function store(next: Row[]) {
    clear();
    const last = next.at(-1);
    if (last && isBlank(last)) return setRows(next);
    setRows([...next, blank(`new-${count}`)]);
    setCount(count + 1);
  }
  const update = (key: string, patch: Partial<Row>) =>
    store(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  function forecastName(name: string): string {
    const id = FORECAST_KEYS[name] ?? name.toLowerCase();
    return categories[id] || t(`forecasts.category.${id}` as MessageKey);
  }
  const offered = (row: Row) =>
    forecastCategoriesOf(row.category).filter((name) => {
      const id = FORECAST_KEYS[name];
      return !id?.startsWith("custom") || categories[id] || name === row.forecastCategory;
    });

  return (
    <PipelineModal
      wide
      title={text("mappingTitle", { layout: text("standard") })}
      busy={busy}
      error={error}
      saveLabel={text("save")}
      canSave={
        signature(rows) !== signature(first) &&
        filled.every((row) => row.label.trim() && isWhole(row.probability))
      }
      onClose={onClose}
      onSave={() =>
        void run(() =>
          save(
            settings.revision,
            filled.map(({ value, label, probability, category, forecastCategory }) => ({
              ...(value === undefined ? {} : { value }),
              label: label.trim(),
              probability: Number(probability),
              category,
              forecastCategory,
            })),
          ),
        ).then((saved) => saved && onClose())
      }
    >
      <p className="text-sm text-text-muted">{text("mappingHelp")}</p>
      <div className="overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border">
            <tr>
              {["stageName", "probability", "recordCategory", "forecastCategory"].map((column) => (
                <th key={column} scope="col" className="py-2 pr-3 font-semibold text-text">
                  {text(column)}
                </th>
              ))}
              <th scope="col">
                <span className="sr-only">{text("actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const name =
                row.label.trim() ||
                (isBlank(row) ? text("newStage") : text("stageNumber", { number: index + 1 }));
              const named = (column: string) => `${text(column)}: ${name}`;
              const options = offered(row);
              return (
                <tr key={row.key} className="border-b border-border last:border-0">
                  <td className="py-2 pr-3">
                    <input
                      className={`${controlClass} w-full`}
                      aria-label={named("stageName")}
                      maxLength={120}
                      value={row.label}
                      onChange={(event) => update(row.key, { label: event.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      className={`${controlClass} w-20`}
                      inputMode="numeric"
                      aria-label={named("probability")}
                      aria-invalid={row.probability !== "" && !isWhole(row.probability)}
                      maxLength={3}
                      value={row.probability}
                      onChange={(event) => update(row.key, { probability: event.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <select
                      className={controlClass}
                      aria-label={named("recordCategory")}
                      value={row.category}
                      onChange={(event) => {
                        const category = event.target.value as Category;
                        update(row.key, {
                          category,
                          forecastCategory: forecastCategoriesOf(category)[0] ?? "Pipeline",
                        });
                      }}
                    >
                      {STAGE_CATEGORIES.map((category) => (
                        <option key={category} value={category}>
                          {text(`category.${CATEGORY_KEYS[category]}`)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 pr-3">
                    <select
                      className={controlClass}
                      aria-label={named("forecastCategory")}
                      value={row.forecastCategory}
                      disabled={options.length < 2}
                      onChange={(event) =>
                        update(row.key, { forecastCategory: event.target.value })
                      }
                    >
                      {options.map((option) => (
                        <option key={option} value={option}>
                          {forecastName(option)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="whitespace-nowrap py-2 text-right">
                    {isBlank(row) ? null : (
                      <>
                        <MoveButtons
                          name={name}
                          index={index}
                          count={filled.length}
                          disabled={busy}
                          onMove={(to) => store(moved(rows, index, to))}
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={text("removeNamed", { name })}
                          isDisabled={busy || row.deals > 0}
                          onPress={() => store(rows.filter(({ key }) => key !== row.key))}
                        >
                          <X className="size-4" aria-hidden="true" />
                        </Button>
                        {row.deals > 0 ? (
                          <span className="block text-xs text-text-muted">
                            {text("stageInUse", { count: row.deals })}
                          </span>
                        ) : null}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </PipelineModal>
  );
}
