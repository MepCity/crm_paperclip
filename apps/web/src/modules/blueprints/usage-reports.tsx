"use client";

import type { AutomationRun } from "@crm/core/automation/model";
import type { BlueprintUsage, Duration } from "@crm/core/blueprints";
import { useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { Choice } from "@/modules/automation-rules/controls";
import { ExecutionLog } from "@/modules/automation-rules/execution-log";
import { useStateName } from "./state-name";

const UNITS = [
  ["day", 86_400],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
] as const;

/** The two largest units that matter: "3 days 4 hr", "12 min". */
export function durationText(seconds: number, language: string): string {
  const first = Math.max(
    0,
    UNITS.findIndex(([, size]) => seconds >= size),
  );
  const start = seconds < 1 ? UNITS.length - 1 : first;
  let rest = seconds;
  return UNITS.slice(start, start + 2)
    .flatMap(([unit, size], index) => {
      const count = Math.floor(rest / size);
      rest -= count * size;
      return count || !index
        ? [new Intl.NumberFormat(language, { style: "unit", unit }).format(count)]
        : [];
    })
    .join(" ");
}

/** How records move through the blueprints, taken from their timelines. */
export function UsageReports({
  orgSlug,
  usage,
  runs,
}: {
  orgSlug: string;
  usage: readonly BlueprintUsage[];
  runs: readonly AutomationRun[];
}) {
  const t = useUiTranslations();
  const stateName = useStateName();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [chosen, setChosen] = useState(
    (usage.find(({ entered }) => entered) ?? usage[0])?.id ?? "",
  );
  const one = usage.find(({ id }) => id === chosen);
  const time = (value: Duration | null, part: "average" | "shortest" | "longest" = "average") =>
    value ? durationText(value[part], format.language ?? format.locale) : "—";
  return (
    <div className="space-y-6">
      <p className="text-md text-text-muted">{t("blueprints.usage.intro")}</p>
      <section aria-label={t("blueprints.usage.overall")} className="space-y-2">
        <h3 className="text-lg font-semibold text-text">{t("blueprints.usage.overall")}</h3>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("blueprints.blueprint")}</TableHead>
              <TableHead>{t("blueprints.module")}</TableHead>
              <TableHead>{t("blueprints.usage.entered")}</TableHead>
              <TableHead>{t("blueprints.usage.active")}</TableHead>
              <TableHead>{t("blueprints.usage.completed")}</TableHead>
              <TableHead>{t("blueprints.usage.left")}</TableHead>
              <TableHead>{t("blueprints.usage.averageTime")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={7} emptyMessage={t("blueprints.empty")}>
            {usage.map((item) => (
              <TableRow key={item.id}>
                <TableCell>{item.name}</TableCell>
                <TableCell>{display.getModulePlural(item.module)}</TableCell>
                <TableCell>{item.entered}</TableCell>
                <TableCell>{item.active}</TableCell>
                <TableCell>{item.completed}</TableCell>
                <TableCell>{item.left}</TableCell>
                <TableCell>{time(item.time)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      {one && (
        <>
          <div className="max-w-sm">
            <Choice
              label={t("blueprints.blueprint")}
              value={chosen}
              options={usage.map(({ id, name }) => ({ id, label: name }))}
              onChange={setChosen}
            />
          </div>
          <section aria-label={t("blueprints.usage.states")} className="space-y-2">
            <h3 className="text-lg font-semibold text-text">{t("blueprints.usage.states")}</h3>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("blueprints.state")}</TableHead>
                  <TableHead>{t("blueprints.usage.active")}</TableHead>
                  <TableHead>{t("blueprints.usage.passed")}</TableHead>
                  <TableHead>{t("blueprints.usage.averageTime")}</TableHead>
                  <TableHead>{t("blueprints.usage.shortest")}</TableHead>
                  <TableHead>{t("blueprints.usage.longest")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody columnCount={6} emptyMessage={t("blueprints.usage.nothing")}>
                {one.states.map((state) => (
                  <TableRow key={state.value}>
                    <TableCell>{stateName(one, state)}</TableCell>
                    <TableCell>{state.active}</TableCell>
                    <TableCell>{state.time?.count ?? 0}</TableCell>
                    <TableCell>{time(state.time)}</TableCell>
                    <TableCell>{time(state.time, "shortest")}</TableCell>
                    <TableCell>{time(state.time, "longest")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
          <section aria-label={t("blueprints.usage.transitions")} className="space-y-2">
            <h3 className="text-lg font-semibold text-text">{t("blueprints.usage.transitions")}</h3>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("blueprints.transitionName")}</TableHead>
                  <TableHead>{t("blueprints.usage.times")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody columnCount={2} emptyMessage={t("blueprints.usage.nothing")}>
                {one.transitions.map((transition) => (
                  <TableRow key={transition.id}>
                    <TableCell>{transition.name}</TableCell>
                    <TableCell>{transition.count}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        </>
      )}
      <ExecutionLog orgSlug={orgSlug} ruleId={null} initial={runs} />
    </div>
  );
}
