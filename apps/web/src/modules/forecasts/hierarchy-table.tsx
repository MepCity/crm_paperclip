"use client";

import {
  type ForecastCategory,
  type ForecastHierarchy,
  type ForecastMeasure,
  type ForecastSettingsInput,
  openCategories,
} from "@crm/core/forecasts/model";
import { type ForecastNode, isMismatch, openValue } from "@crm/core/forecasts/tree";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useForecastLabels } from "./labels";

/** What each number of a row links to. */
type DealsHref = (node: string, category: ForecastCategory | "open") => string;

const number = "px-3 py-2 text-right whitespace-nowrap tabular-nums";

/** The targets of the hierarchy and, for a forecast that exists, how far they are reached. */
export function HierarchyTable({
  root,
  hierarchy,
  measure,
  currency,
  categories,
  dealsHref,
  editing,
  onTarget,
  onPeers,
  extra,
}: {
  /** With the typed targets in place. */
  root: ForecastNode;
  hierarchy: ForecastHierarchy | undefined;
  measure: ForecastMeasure;
  currency: string;
  categories: ForecastSettingsInput["categories"];
  /** Absent while there are no numbers yet. */
  dealsHref?: DealsHref;
  editing: boolean;
  onTarget?(node: string, value: DecimalValue): void;
  onPeers?(node: string): void;
  /** What stands under a target, such as a proposal waiting for an answer. */
  extra?(node: ForecastNode): ReactNode;
}) {
  const labels = useForecastLabels();
  const { t, format } = labels;
  const open = openCategories(categories);
  const amount = (value: number) => labels.amount(value, measure, currency);
  const digits = measure === "revenue" ? (format.currencies?.[currency]?.decimalPlaces ?? 2) : 0;

  const rows = (node: ForecastNode, depth: number, siblings: number): ReactNode[] => {
    const name = labels.node(node);
    const achieved = node.figures.closed?.value ?? 0;
    const target = node.target.amount;
    const figure = (category: ForecastCategory | "open") => {
      const { count, value } =
        category === "open"
          ? openValue(node.figures)
          : (node.figures[category] ?? { count: 0, value: 0 });
      return (
        <td key={category} className={number}>
          {count && dealsHref ? (
            <Link href={dealsHref(node.id, category)}>{amount(value)}</Link>
          ) : (
            amount(value)
          )}
        </td>
      );
    };
    return [
      <tr key={node.id} className="border-b border-border align-top">
        <th
          scope="row"
          className="whitespace-nowrap px-3 py-2 text-left font-normal"
          style={{ paddingLeft: `${depth * 1.25 + 0.75}rem` }}
        >
          <span className="inline-flex items-center gap-2">
            {["user", "former", "others"].includes(node.kind) ? (
              <Icons.circleUser className="size-4 shrink-0" aria-hidden />
            ) : (
              <Icons.briefcase className="size-4 shrink-0" aria-hidden />
            )}
            <span className={node.kind === "user" ? "" : "font-semibold"}>{name}</span>
          </span>
        </th>
        <td className={number}>
          {editing && node.editable ? (
            <div className="ml-auto flex w-48 flex-col items-end gap-1">
              <DecimalField
                label={t("forecasts.targetOf", { name })}
                hideLabel
                value={target}
                minValue={0}
                maximumFractionDigits={digits}
                errorMessage={t("forecasts.notNumber")}
                onChange={(value) => onTarget?.(node.id, value)}
              />
              {siblings > 1 && target !== null && (
                <Button variant="ghost" size="sm" onPress={() => onPeers?.(node.id)}>
                  {t("forecasts.applyPeers")}
                </Button>
              )}
            </div>
          ) : target === null ? (
            "–"
          ) : (
            amount(target)
          )}
          {isMismatch(node) && (
            <p className="mt-1 whitespace-normal text-sm text-warning">
              {t("forecasts.mismatch", {
                split: amount(node.split ?? 0),
                target: amount(target ?? 0),
              })}
            </p>
          )}
          {extra?.(node)}
        </td>
        {dealsHref && (
          <>
            {figure("closed")}
            <td className={number}>{labels.percent(achieved, target)}</td>
            <td className={number}>{target === null ? "–" : amount(target - achieved)}</td>
            <td className={number}>{labels.percent((target ?? 0) - achieved, target)}</td>
            {open.map(figure)}
            {figure("open")}
          </>
        )}
      </tr>,
      ...node.children.flatMap((child) =>
        rows(
          child,
          depth + 1,
          node.children.filter((other) => other.kind === child.kind && other.editable).length,
        ),
      ),
    ];
  };
  const heads = dealsHref
    ? [
        t("forecasts.target"),
        t("forecasts.achieved"),
        t("forecasts.achievedPercent"),
        t("forecasts.gap"),
        t("forecasts.gapPercent"),
        ...open.map((id) => labels.category(id, categories)),
        t("forecasts.open"),
      ]
    : [t("forecasts.target")];
  return (
    <div className="overflow-x-auto">
      <table className={`${dealsHref ? "w-full" : ""} border-collapse text-md`}>
        <thead className="border-b border-border text-sm text-text-muted">
          <tr>
            <th className="px-3 py-2 text-left font-normal">
              {t(hierarchy === "territories" ? "forecasts.territoryRow" : "forecasts.row")}
            </th>
            {heads.map((head) => (
              <th key={head} className="px-3 py-2 text-right font-normal">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{rows(root, 0, 1)}</tbody>
      </table>
    </div>
  );
}
