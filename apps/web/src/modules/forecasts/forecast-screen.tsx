"use client";

import type { Forecast, ForecastDealPage } from "@crm/core/forecasts";
import {
  type ForecastCategory,
  MAX_TARGET,
  type OpenCategory,
  openCategories,
} from "@crm/core/forecasts/model";
import { type ForecastNode, findNode, forecastNodes, openValue } from "@crm/core/forecasts/tree";
import { formatDate } from "@crm/core/format";
import { serializeCsv } from "@crm/core/transfer/csv";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Pagination } from "@/components/ui/pagination";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleRecordPath, moduleTabPath } from "@/lib/crm-paths";
import { saveBlob } from "@/lib/save-blob";
import { DeleteForecast } from "./delete-forecast";
import { STATE_BADGE } from "./forecasts-screen";
import { HierarchyTable } from "./hierarchy-table";
import { type ForecastLabels, useForecastLabels } from "./labels";
import type { ForecastActions } from "./port";
import { Refusal } from "./refusal";
import {
  changedTargets,
  hasMismatch,
  peerDrafts,
  type TargetDrafts,
  withDrafts,
} from "./target-drafts";
import { useForecastAction } from "./use-forecast-action";

export interface Drill {
  node: string;
  category: ForecastCategory | "open" | undefined;
  page: number;
  pageSize: number;
  result: ForecastDealPage;
}

export function ForecastScreen({
  orgSlug,
  forecast,
  manages,
  drill,
  actions,
}: {
  orgSlug: string;
  forecast: Forecast;
  manages: boolean;
  /** The deals behind the number that was opened. */
  drill?: Drill | undefined;
  actions: ForecastActions;
}) {
  const labels = useForecastLabels();
  const { t, format } = labels;
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<TargetDrafts>({});
  const { pending, failure, run } = useForecastAction();
  const { id, measure, currency, categories, model, tree } = forecast;
  const closed = forecast.state === "completed" || forecast.state === "archived";
  const root = withDrafts(tree, drafts, model);
  const changed = changedTargets(tree, drafts);
  const [touched] = useChanged(changed);
  const unsaved = useUnsavedChanges(editing && touched);
  const editable =
    !closed && !forecast.locked && [...forecastNodes(tree)].some((node) => node.editable);
  const proposing = model === "bottom_up" && !closed;
  // One row, or one in every territory the person is in.
  const parents = proposing
    ? [...forecastNodes(tree)].flatMap((parent) =>
        parent.children.flatMap((node) => (node.own && !node.editable ? [{ node, parent }] : [])),
      )
    : [];
  const own = proposing && tree.own && !tree.editable ? [{ node: tree, parent: null }] : parents;
  const list = moduleTabPath(orgSlug, "Forecasts");
  const path = `${list}/${id}`;
  const title = labels.title(forecast);
  const amount = (value: number) => labels.amount(value, measure, currency);
  const dealsHref = (node: string, category?: ForecastCategory | "open", page = 1) => {
    const query = new URLSearchParams({
      node,
      ...(category ? { category } : {}),
      ...(page > 1 ? { page: String(page) } : {}),
    });
    return `${path}?${query}#deals`;
  };
  const achieved = root.figures.closed ?? { count: 0, value: 0 };
  const target = root.target.amount;
  const cards: [string, string, string?][] = [
    [t("forecasts.target"), target === null ? "–" : amount(target)],
    [t("forecasts.achieved"), amount(achieved.value), labels.percent(achieved.value, target)],
    [
      t("forecasts.gap"),
      target === null ? "–" : amount(target - achieved.value),
      labels.percent((target ?? 0) - achieved.value, target),
    ],
    [
      t("forecasts.open"),
      amount(openValue(root.figures).value),
      t("forecasts.count", { count: openValue(root.figures).count }),
    ],
  ];

  async function save() {
    if (!changed) return;
    if ((await run(() => actions.setTargets(id, changed))) === false) return;
    setDrafts({});
    setEditing(false);
  }

  return (
    <section aria-label={title} className="min-h-full bg-bg text-text">
      {unsaved.dialog}
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-surface p-3">
        <Link href={list} aria-label={t("shell.forecasts")} variant="icon">
          <Icons.arrowLeft className="size-4" aria-hidden />
        </Link>
        <div className="mr-auto">
          <h1 className="text-xl font-semibold">
            {title}{" "}
            <Badge variant={STATE_BADGE[forecast.state]}>
              {t(`forecasts.state.${forecast.state}`)}
            </Badge>
            {forecast.locked && !closed && <Badge>{t("forecasts.locked")}</Badge>}
          </h1>
          <p className="text-sm text-text-muted">
            {[
              t(`forecasts.measure.${measure}`),
              ...(forecast.split && forecast.split !== "none"
                ? [t(`forecasts.splits.${forecast.split}`)]
                : []),
              labels.unit(forecast.unit),
              t(`forecasts.models.${model}`),
              t("forecasts.dates", {
                from: formatDate(forecast.from, format),
                to: formatDate(forecast.to, format),
              }),
            ].join(" · ")}
          </p>
        </div>
        <Button
          variant="secondary"
          onPress={() =>
            saveBlob(
              new Blob([`\uFEFF${csv(root, forecast, labels)}`], {
                type: "text/csv;charset=utf-8",
              }),
              `${title}.csv`,
            )
          }
        >
          {t("forecasts.exportCsv")}
        </Button>
        {manages && !closed && (
          <>
            <Button
              variant="secondary"
              isPending={pending}
              onPress={() => void run(() => actions.lock(id, !forecast.locked))}
            >
              {t(forecast.locked ? "forecasts.unlock" : "forecasts.lock")}
            </Button>
            <Link href={`${path}/edit`} variant="secondary">
              {t("common.actions.edit")}
            </Link>
          </>
        )}
        {manages && (
          <DeleteForecast
            id={id}
            name={title}
            remove={actions.remove}
            onDeleted={() => router.push(list)}
          />
        )}
      </header>
      <div className="space-y-5 p-4">
        {closed && (
          <p className="text-sm text-text-muted">
            {t("forecasts.frozen", { day: formatDate(forecast.to, format) })}
          </p>
        )}
        <dl className="grid gap-4 sm:grid-cols-4">
          {cards.map(([name, value, note]) => (
            <div key={name} className="rounded-lg border border-border bg-surface p-4">
              <dt className="text-sm text-text-muted">{name}</dt>
              <dd className="text-xl font-semibold tabular-nums">{value}</dd>
              {note && <dd className="text-sm text-text-muted">{note}</dd>}
            </div>
          ))}
        </dl>
        {own.map(({ node, parent }) => (
          <Proposal
            // A new answer of the superior starts from what is stored.
            key={node.id + JSON.stringify(node.target)}
            node={node}
            territory={
              own.length > 1 && parent && forecast.hierarchy === "territories"
                ? labels.node(parent)
                : null
            }
            locked={forecast.locked}
            labels={labels}
            forecast={forecast}
            propose={actions.propose}
          />
        ))}
        <form
          className="rounded-lg border border-border bg-surface"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <HierarchyTable
            root={root}
            hierarchy={forecast.hierarchy}
            measure={measure}
            currency={currency}
            categories={categories}
            dealsHref={dealsHref}
            editing={editing}
            onTarget={(node, value) => setDrafts({ ...drafts, [node]: value })}
            onPeers={(node) =>
              setDrafts({
                ...drafts,
                ...peerDrafts(
                  root,
                  node,
                  drafts[node] ?? findNode(root, node)?.target.amount ?? null,
                ),
              })
            }
            extra={(node) =>
              node.kind === "user" && node.target.status ? (
                <Decision
                  node={node}
                  name={labels.node(node)}
                  amount={amount}
                  open={editable && node.editable && !editing}
                  busy={pending}
                  decide={(approve, proposed) =>
                    void run(() => actions.decide(id, { node: node.id, approve, proposed }))
                  }
                />
              ) : null
            }
          />
          <footer className="flex flex-wrap items-center gap-3 p-3">
            {editing ? (
              <>
                <Button
                  type="submit"
                  isPending={pending}
                  isDisabled={!changed || Object.keys(changed).length === 0}
                >
                  {t("forecasts.saveTargets")}
                </Button>
                <Button
                  variant="secondary"
                  isDisabled={pending}
                  onPress={() => {
                    setDrafts({});
                    setEditing(false);
                  }}
                >
                  {t("common.actions.cancel")}
                </Button>
                {hasMismatch(root) && (
                  <p role="status" className="text-sm text-warning">
                    {t("forecasts.mismatchSave")}
                  </p>
                )}
              </>
            ) : (
              editable && (
                <Button variant="secondary" onPress={() => setEditing(true)}>
                  {t("forecasts.editTargets")}
                </Button>
              )
            )}
            <Refusal failure={failure} />
          </footer>
        </form>
        {drill && (
          <Deals
            orgSlug={orgSlug}
            drill={drill}
            forecast={forecast}
            labels={labels}
            closeHref={path}
            href={(page) => dealsHref(drill.node, drill.category, page)}
          />
        )}
      </div>
    </section>
  );
}

/** Where a proposal stands, and the answer of the superior. */
function Decision({
  node,
  name,
  amount,
  open,
  busy,
  decide,
}: {
  node: ForecastNode;
  name: string;
  amount(value: number): string;
  open: boolean;
  busy: boolean;
  decide(approve: boolean, proposed: number): void;
}) {
  const { t } = useForecastLabels();
  const { proposed, status } = node.target;
  if (!status || proposed === null) return null;
  return (
    <div className="mt-1 space-y-1 text-sm text-text-muted">
      <p>{t("forecasts.proposed", { value: amount(proposed) })}</p>
      <p>{t(`forecasts.status.${status}`)}</p>
      {status === "submitted" && open && (
        <p className="flex justify-end gap-2">
          <Button
            size="sm"
            isDisabled={busy}
            aria-label={t("forecasts.approveOf", { name })}
            onPress={() => decide(true, proposed)}
          >
            {t("forecasts.approve")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={busy}
            aria-label={t("forecasts.rejectOf", { name })}
            onPress={() => decide(false, proposed)}
          >
            {t("forecasts.reject")}
          </Button>
        </p>
      )}
    </div>
  );
}

function Proposal({
  node,
  territory,
  forecast,
  locked,
  labels,
  propose,
}: {
  node: ForecastNode;
  /** Named where the person has more than one target. */
  territory: string | null;
  forecast: Forecast;
  locked: boolean;
  labels: ForecastLabels;
  propose: ForecastActions["propose"];
}) {
  const { t, format } = labels;
  const [value, setValue] = useState<DecimalValue>(node.target.proposed ?? node.target.amount);
  const { pending, failure, run } = useForecastAction();
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (typeof value === "number") void run(() => propose(forecast.id, value, node.id));
      }}
    >
      <DecimalField
        label={
          territory === null
            ? t("forecasts.propose")
            : t("forecasts.proposeFor", { name: territory })
        }
        value={value}
        minValue={0}
        maxValue={MAX_TARGET}
        maximumFractionDigits={
          forecast.measure === "revenue"
            ? (format.currencies?.[forecast.currency]?.decimalPlaces ?? 2)
            : 0
        }
        errorMessage={typeof value === "string" ? t("forecasts.notNumber") : ""}
        isDisabled={locked}
        onChange={setValue}
      />
      <Button type="submit" isPending={pending} isDisabled={locked || typeof value !== "number"}>
        {t("forecasts.submit")}
      </Button>
      {node.target.status && <p>{t(`forecasts.status.${node.target.status}`)}</p>}
      <Refusal failure={failure} />
    </form>
  );
}

function Deals({
  orgSlug,
  drill,
  forecast,
  labels,
  closeHref,
  href,
}: {
  orgSlug: string;
  drill: Drill;
  forecast: Forecast;
  labels: ForecastLabels;
  closeHref: string;
  href(page: number): string;
}) {
  const { t, format } = labels;
  const adapter = useMetadataDisplayAdapter();
  const { result, category } = drill;
  const node = findNode(forecast.tree, drill.node);
  const amount = (value: number) => labels.amount(value, forecast.measure, forecast.currency);
  const name = node ? labels.node(node) : "";
  const shows = (field: string) => !result.hidden.includes(field);
  const count = t("forecasts.count", { count: result.count });
  const columns: [string, string][] = (
    [
      ["Deal_Name", "Deal Name"],
      ["Owner", "Deal Owner"],
      ["Stage", "Stage"],
      ["Closing_Date", "Closing Date"],
    ] as [string, string][]
  )
    .filter(([field]) => shows(field))
    .map(([apiName, label]) => [apiName, adapter.getFieldLabel("Deals", { apiName, label })]);
  return (
    <section
      id="deals"
      aria-label={t("forecasts.dealsOf", { name })}
      className="rounded-lg border border-border bg-surface"
    >
      <header className="flex items-center gap-3 p-3">
        <h2 className="font-semibold">{t("forecasts.dealsOf", { name })}</h2>
        <p className="mr-auto text-sm text-text-muted">
          {category === undefined
            ? t("forecasts.allCategories")
            : category === "open"
              ? t("forecasts.open")
              : labels.category(category, forecast.categories)}{" "}
          ·{" "}
          {forecast.measure === "revenue"
            ? t("forecasts.dealTotal", { deals: count, value: amount(result.value) })
            : count}
        </p>
        <Link href={closeHref} scroll={false}>
          {t("forecasts.closeDeals")}
        </Link>
      </header>
      {result.count === 0 ? (
        <p className="p-3">{t("forecasts.noDeals")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-md">
            <thead className="border-b border-border text-sm text-text-muted">
              <tr>
                {columns.map(([field, label]) => (
                  <th key={field} className="px-3 py-2 font-normal">
                    {label}
                  </th>
                ))}
                <th className="px-3 py-2 font-normal">{t("forecasts.categoryColumn")}</th>
                {forecast.measure === "revenue" && (
                  <th className="px-3 py-2 text-right font-normal">
                    {t("forecasts.measure.revenue")}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {result.deals.map((deal, index) => (
                <tr
                  key={deal.closed ? `closed:${index}` : deal.id}
                  className="border-b border-border last:border-0"
                >
                  {deal.closed && columns.length > 0 && (
                    <td className="px-3 py-2 text-text-muted" colSpan={columns.length}>
                      {t("forecasts.closedDeal")}
                    </td>
                  )}
                  {!deal.closed && shows("Deal_Name") && (
                    <td className="px-3 py-2">
                      <Link href={moduleRecordPath(orgSlug, "Deals", deal.id)}>{deal.name}</Link>
                    </td>
                  )}
                  {!deal.closed && shows("Owner") && (
                    <td className="px-3 py-2">{deal.ownerName ?? t("forecasts.former")}</td>
                  )}
                  {!deal.closed && shows("Stage") && (
                    <td className="px-3 py-2">
                      {adapter.getPicklistOptionLabel("Deals", "Stage", {
                        storedValue: deal.stageValue,
                        displayValue: deal.stage,
                      })}
                    </td>
                  )}
                  {!deal.closed && shows("Closing_Date") && (
                    <td className="px-3 py-2">{formatDate(deal.closingDate, format)}</td>
                  )}
                  <td className="px-3 py-2">
                    {labels.category(deal.category as OpenCategory, forecast.categories)}
                  </td>
                  {forecast.measure === "revenue" && (
                    <td className="px-3 py-2 text-right tabular-nums">
                      {deal.value === null ? t("forecasts.noAmount") : amount(deal.value)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="p-3">
        <Pagination
          page={drill.page}
          pageCount={Math.ceil(result.count / drill.pageSize)}
          href={href}
        />
      </div>
    </section>
  );
}

/** The table as a file, with plain numbers. */
function csv(root: ForecastNode, forecast: Forecast, labels: ForecastLabels): string {
  const { t } = labels;
  const open = openCategories(forecast.categories);
  return serializeCsv(
    [
      t(forecast.hierarchy === "territories" ? "forecasts.territoryRow" : "forecasts.row"),
      t("forecasts.target"),
      t("forecasts.achieved"),
      t("forecasts.gap"),
      ...open.map((id) => labels.category(id, forecast.categories)),
      t("forecasts.open"),
    ],
    [...forecastNodes(root)].map((node) => {
      const achieved = node.figures.closed?.value ?? 0;
      const target = node.target.amount;
      return [
        labels.node(node),
        ...[
          target,
          achieved,
          target === null ? null : Number((target - achieved).toFixed(6)),
          ...open.map((id) => node.figures[id]?.value ?? 0),
          openValue(node.figures).value,
        ].map((value) => (value === null ? "" : String(value))),
      ];
    }),
  );
}
