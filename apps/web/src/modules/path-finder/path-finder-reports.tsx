"use client";

import type { FinderReports } from "@crm/core/path-finder/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { MultiSelect } from "@/components/ui/multi-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { HeaderFilter, PageLinks } from "@/modules/automation-rules/list-parts";
import { JourneyGraph, SankeyGraph } from "./path-finder-graphs";

export type ReportView = "paths" | "sankey" | "journey";

export function reportUrl(
  path: string,
  view: ReportView,
  state: string,
  contains: readonly string[],
  page = 0,
) {
  const query = new URLSearchParams({ tab: "reports", view });
  if (state) query.set("state", state);
  for (const id of contains) query.append("contains", id);
  if (page) query.set("page", String(page + 1));
  return `${path}?${query}`;
}

export function PathFinderReports({
  data,
  name,
  path,
  view,
  state,
  contains,
  page = 0,
}: {
  data: FinderReports;
  name: string;
  path: string;
  view: ReportView;
  state: string;
  contains: readonly string[];
  page?: number;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [selected, setSelected] = useState(contains);
  const labels = new Map(data.states.map(({ id, name }) => [id, name]));
  const options = data.states.map(({ id, name }) => ({ id, label: name }));
  const label = (id: string) => labels.get(id) ?? id;
  return (
    <div className="space-y-4">
      <PageLinks
        label={t("modules.pathFinder.reports")}
        look="pills"
        current={view}
        pages={[
          {
            id: "paths",
            label: t("modules.pathFinder.pathReport"),
            href: reportUrl(path, "paths", state, contains),
          },
          {
            id: "sankey",
            label: t("modules.pathFinder.sankey"),
            href: reportUrl(path, "sankey", state, []),
          },
          {
            id: "journey",
            label: t("modules.pathFinder.journeyReport"),
            href: reportUrl(path, "journey", state, []),
          },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3">
        <HeaderFilter
          label={t("modules.pathFinder.stage")}
          all={t("modules.pathFinder.allStages")}
          value={state}
          options={options}
          onChange={(state) => router.push(reportUrl(path, view, state, contains))}
        />
        {view === "paths" && (
          <>
            <MultiSelect
              label={t("modules.pathFinder.pathContains")}
              placeholder={t("modules.pathFinder.pathContains")}
              options={options}
              value={selected}
              onChange={setSelected}
            />
            <Button
              variant="secondary"
              onPress={() => router.push(reportUrl(path, view, state, selected))}
            >
              {t("modules.pathFinder.applyFilter")}
            </Button>
          </>
        )}
      </div>
      {view === "paths" ? (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("modules.pathFinder.path")}</TableHead>
                <TableHead>{t("modules.pathFinder.customers")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={2} emptyMessage={t("modules.pathFinder.noPaths")}>
              {data.paths.map(({ states, count }) => (
                <TableRow key={JSON.stringify(states)}>
                  <TableCell>{states.map(label).join(" → ")}</TableCell>
                  <TableCell>{count}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {(page > 0 || data.hasMorePaths) && (
            <nav aria-label={t("modules.pathFinder.pathReport")} className="flex justify-end gap-3">
              {page > 0 && (
                <Link href={reportUrl(path, view, state, contains, page - 1)}>
                  {t("records.list.previous")}
                </Link>
              )}
              {data.hasMorePaths && (
                <Link href={reportUrl(path, view, state, contains, page + 1)}>
                  {t("records.list.next")}
                </Link>
              )}
            </nav>
          )}
        </>
      ) : (
        <>
          {view === "sankey" ? (
            <div className="overflow-x-auto">
              <SankeyGraph data={data} />
            </div>
          ) : (
            <JourneyGraph data={data} name={name} />
          )}
          <Table label={t("modules.pathFinder.transitions")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("modules.pathFinder.from")}</TableHead>
                <TableHead>{t("modules.pathFinder.to")}</TableHead>
                <TableHead>{t("modules.pathFinder.transitions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={3} emptyMessage={t("modules.pathFinder.noPaths")}>
              {data.flows.map(({ from, to, count }) => (
                <TableRow key={`${from}/${to}`}>
                  <TableCell>{label(from)}</TableCell>
                  <TableCell>{label(to)}</TableCell>
                  <TableCell>{count}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </div>
  );
}
