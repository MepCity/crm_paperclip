"use client";

import { formatDate } from "@crm/core/format";
import { useEffect, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUsers } from "@/lib/api/client/hooks";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { errorText } from "@/modules/approvals/error-text";
import { FilterCaret, FilterMenu } from "@/modules/approvals/filter-menu";
import { TransitionButton, useTransitions } from "./record-blueprint";
import { type BlueprintJob, fetchBlueprintJobs, fetchBlueprintStatus } from "./run-api";
import { useStateName } from "./state-name";

const thCls = "px-3 h-[52px] whitespace-nowrap text-[15px] font-semibold text-text";
const tdCls = "px-3 py-3 text-[15px]";
const PAGE = 50;
const NO_FILTERS = { module: "", owner: "", state: "" };
type Filter = keyof typeof NO_FILTERS;

/** Records waiting for a transition, which can be taken from here without opening the record. */
export function BlueprintJobs({ orgSlug, onMoved }: { orgSlug: string; onMoved: () => void }) {
  const t = useUiTranslations();
  const stateName = useStateName();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const users = useUsers().data ?? [];
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [jobs, setJobs] = useState<BlueprintJob[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [openFilter, setOpenFilter] = useState<Filter | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [version, setVersion] = useState(0);
  const latest = useRef(0);
  const { start, busy, dialog } = useTransitions({
    orgSlug,
    onMoved: () => {
      setVersion((current) => current + 1);
      onMoved();
    },
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: `t` only words the failure, `version` asks again.
  useEffect(() => {
    const request = ++latest.current;
    setError(null);
    fetchBlueprintJobs(orgSlug, scope)
      .then((items) => {
        if (request === latest.current) setJobs(items);
      })
      .catch((failure: unknown) => {
        if (request !== latest.current) return;
        setJobs([]);
        setError(errorText(failure, t("approvals.loadError")));
      });
  }, [orgSlug, scope, version]);

  async function take(job: BlueprintJob, transitionId: string) {
    try {
      const status = await fetchBlueprintStatus(orgSlug, job.module, job.recordId);
      const transition = status?.transitions.find(({ id }) => id === transitionId);
      if (!status || !transition || status.state.value !== job.state.value) {
        toast({ variant: "danger", title: t("serverErrors.messages.blueprintMoved") });
        setVersion((current) => current + 1);
        return;
      }
      await start(job.module, job.recordId, status, transition);
    } catch (failure) {
      toast({ variant: "danger", title: errorText(failure, t("blueprints.run.failed")) });
      setVersion((current) => current + 1);
    }
  }

  const all = jobs ?? [];
  const ownerName = (id: string | null) =>
    users.find(({ userId }) => userId === id)?.name ?? id ?? "";
  const stateLabel = (job: BlueprintJob) => stateName(job, job.state);
  const choices = (label: string, entries: readonly (readonly [string, string])[]) => [
    { id: "", label },
    ...[...new Map(entries)]
      .map(([id, text]) => ({ id, label: text }))
      .sort((a, b) => a.label.localeCompare(b.label, format.language ?? format.locale)),
  ];
  const options = {
    module: choices(
      t("approvals.allModules"),
      all.map((job) => [job.module, display.getModulePlural(job.module)]),
    ),
    owner: choices(
      t("approvals.columns.owners"),
      all.map((job) => [job.owner ?? "-", ownerName(job.owner)]),
    ),
    // The same value may be a state of two modules; the label is what people filter by.
    state: choices(
      t("approvals.all"),
      all.map((job) => [stateLabel(job), stateLabel(job)]),
    ),
  };
  const rows = all.filter(
    (job) =>
      (!filters.module || job.module === filters.module) &&
      (!filters.owner || (job.owner ?? "-") === filters.owner) &&
      (!filters.state || stateLabel(job) === filters.state),
  );
  const filterHead = (name: Filter) => {
    const open = openFilter === name;
    const chosen = options[name].find(({ id }) => id === filters[name]) ?? options[name][0];
    return (
      <th className={`${thCls} relative`}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpenFilter(open ? null : name)}
          className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap font-semibold text-text"
        >
          <span>{chosen?.label}</span>
          <FilterCaret open={open} />
        </button>
        {open && (
          <FilterMenu
            options={options[name]}
            value={filters[name]}
            onSelect={(id) => {
              setFilters((current) => ({ ...current, [name]: id }));
              setShown(PAGE);
              setOpenFilter(null);
            }}
          />
        )}
      </th>
    );
  };
  const message = (text: string) => (
    <tr>
      <td colSpan={6} className="h-14 text-center text-[15px] font-normal text-text-muted">
        {text}
      </td>
    </tr>
  );

  return (
    <>
      <label className="mb-4 flex w-fit items-center gap-2 text-md text-text">
        {t("approvals.jobs.scope")}
        <select
          className={controlClass}
          value={scope}
          onChange={(event) => {
            setScope(event.target.value as "mine" | "all");
            setFilters(NO_FILTERS);
            setShown(PAGE);
            setJobs(null);
          }}
        >
          <option value="mine">{t("blueprints.jobs.scopeMine")}</option>
          <option value="all">{t("blueprints.jobs.scopeAll")}</option>
        </select>
      </label>
      {error && (
        <div role="alert" className="mb-4 rounded-md border border-danger p-4 text-sm text-danger">
          {error}
        </div>
      )}
      <div className="overflow-visible rounded-lg border border-border bg-surface">
        <table className="w-full text-left">
          <thead className="border-b border-border">
            <tr>
              <th className={thCls}>{t("approvals.columns.record")}</th>
              {filterHead("module")}
              {filterHead("owner")}
              {filterHead("state")}
              <th className={thCls}>{t("approvals.columns.blueprint")}</th>
              <th className={thCls}>{t("approvals.actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {jobs === null
              ? message(t("approvals.loading"))
              : rows.length === 0
                ? message(t("approvals.jobs.noApprovals"))
                : rows.slice(0, shown).map((job) => (
                    <tr key={`${job.module}:${job.recordId}`}>
                      <td className={`${tdCls} font-semibold`}>
                        <Link href={moduleRecordPath(orgSlug, job.module, job.recordId)}>
                          {job.name}
                        </Link>
                      </td>
                      <td className={`${tdCls} text-text-muted`}>
                        {display.getModuleSingular(job.module)}
                      </td>
                      <td className={`${tdCls} text-text-muted`}>{ownerName(job.owner)}</td>
                      <td className={`${tdCls} text-text`}>
                        {stateLabel(job)}
                        <span className="block text-sm text-text-muted">
                          {t("blueprints.jobs.since", { date: formatDate(job.since, format) })}
                        </span>
                      </td>
                      <td className={`${tdCls} text-text`}>{job.blueprint}</td>
                      <td className={tdCls}>
                        <div className="flex flex-wrap gap-2">
                          {job.transitions.map((transition) => (
                            <TransitionButton
                              key={transition.id}
                              color={transition.color}
                              name={transition.name}
                              disabled={busy}
                              onClick={() => void take(job, transition.id)}
                            />
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
          </tbody>
        </table>
      </div>
      {rows.length > shown && (
        <div className="py-3 text-center">
          <Button variant="ghost" onPress={() => setShown((count) => count + PAGE)}>
            {t("approvals.loadMore")}
          </Button>
        </div>
      )}
      {dialog}
    </>
  );
}
