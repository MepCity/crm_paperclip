"use client";

import type { FinderDetail, TouchpointModule } from "@crm/core/path-finder/model";
import type { Criteria } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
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
import { HeaderFilter, PageLinks, RowMenu } from "@/modules/automation-rules/list-parts";
import { changeFinder, finderUrl } from "./api";
import { PathFinderStatus } from "./path-finder-list";

export function PathFinderOverview({
  orgSlug,
  finder,
  modules,
  tab = "setup",
  children,
}: {
  orgSlug: string;
  finder: FinderDetail;
  modules: Readonly<Record<string, TouchpointModule>>;
  tab?: "setup" | "reports" | "records";
  children?: ReactNode;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const router = useRouter();
  const [stage, setStage] = useState("");
  const [confirm, setConfirm] = useState<"delete" | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const path = finderUrl(orgSlug, finder.id);
  const shown = finder.stages.filter(({ id }) => !stage || id === stage);
  const fieldOf = (module: string, name: string) =>
    modules[module]?.fields.find(({ apiName }) => apiName === name);
  const fieldLabel = (module: string, name: string) => {
    const field = fieldOf(module, name);
    return field ? display.getFieldLabel(module, field) : name;
  };

  function condition(module: string, criteria: Criteria): string {
    if ("group" in criteria) {
      const join = t(
        criteria.groupOperator === "or" ? "modules.pathFinder.or" : "modules.pathFinder.and",
      );
      return `(${criteria.group.map((child) => condition(module, child)).join(` ${join} `)})`;
    }
    const { field, value, comparator } = criteria;
    const option = fieldOf(module, field)?.picklist?.find(
      ({ storedValue }) => storedValue === value,
    );
    const expected = option
      ? display.getPicklistOptionLabel(module, field, option)
      : typeof value === "object" && value !== null && "name" in value
        ? String(value.name)
        : typeof value === "object" && value !== null
          ? JSON.stringify(value)
          : String(value ?? "");
    const label = fieldLabel(module, field);
    return comparator === "equal"
      ? t("modules.pathFinder.equals", { field: label, value: expected })
      : t("modules.pathFinder.condition", {
          field: label,
          operator: t(`criteria.operators.${comparator}`),
          value: expected,
        });
  }

  async function mutate(method: "POST" | "DELETE") {
    setBusy(true);
    setError(false);
    try {
      await changeFinder(orgSlug, method, finder.id);
      if (method === "DELETE") router.push(finderUrl(orgSlug));
      router.refresh();
    } catch (error) {
      setError(true);
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (!finder.stages.some(({ end }) => end)) {
      router.push(`${path}?edit=1`);
      return;
    }
    setBusy(true);
    setError(false);
    try {
      const { id, name, description, stages, updatedAt } = finder;
      await changeFinder(orgSlug, "PUT", id, {
        name,
        description,
        stages,
        updatedAt,
        mode: "start",
      });
      router.refresh();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label={finder.name} className="space-y-5 rounded-md bg-surface p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href={finderUrl(orgSlug)} aria-label={t("common.actions.back")}>
          <Icons.arrowLeft aria-hidden className="size-5" />
        </Link>
        <h2 className="text-xl font-semibold text-text">{finder.name}</h2>
        <PathFinderStatus status={finder.status} />
        <div className="grow" />
        <Button variant="secondary" onPress={() => router.push(`${path}?edit=1`)}>
          {t("modules.pathFinder.edit")}
        </Button>
        {finder.status !== "active" && (
          <Button isDisabled={busy} onPress={() => void start()}>
            {t("modules.pathFinder.start")}
          </Button>
        )}
        <RowMenu
          name={finder.name}
          actions={[
            ...(finder.status === "active"
              ? [
                  {
                    id: "deactivate",
                    label: t("modules.pathFinder.deactivate"),
                    onAction: () => void mutate("POST").catch(() => undefined),
                  },
                ]
              : []),
            {
              id: "delete",
              label: t("common.actions.delete"),
              onAction: () => {
                setError(false);
                setConfirm("delete");
              },
            },
          ]}
        />
      </div>
      {finder.description && <p className="text-text-muted">{finder.description}</p>}
      {finder.limited && (
        <p role="status" className="rounded-md border border-border px-3 py-2">
          {t("modules.pathFinder.limited")}
        </p>
      )}
      {error && !confirm && (
        <p role="alert" className="text-danger">
          {t("modules.pathFinder.saveFailed")}
        </p>
      )}
      <ConfirmDialog
        isOpen={confirm === "delete"}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={t("common.actions.delete")}
        message={t("modules.pathFinder.deletePrompt", { name: finder.name })}
        confirmLabel={t("common.actions.delete")}
        cancelLabel={t("common.actions.cancel")}
        errorMessage={error ? t("modules.pathFinder.saveFailed") : null}
        busy={busy}
        tone="danger"
        onConfirm={() => mutate("DELETE")}
      />
      <PageLinks
        label={finder.name}
        current={tab}
        pages={[
          { id: "setup", label: t("modules.pathFinder.setup"), href: path },
          { id: "reports", label: t("modules.pathFinder.reports"), href: `${path}?tab=reports` },
          { id: "records", label: t("modules.pathFinder.trails"), href: `${path}?tab=records` },
        ]}
      />
      {tab === "setup" ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <HeaderFilter
                  label={t("modules.pathFinder.stage")}
                  all={t("modules.pathFinder.allStages")}
                  value={stage}
                  options={finder.stages.map(({ id, name }) => ({ id, label: name }))}
                  onChange={setStage}
                />
              </TableHead>
              <TableHead>{t("modules.pathFinder.listens")}</TableHead>
              <TableHead>{t("modules.pathFinder.module")}</TableHead>
              <TableHead>{t("modules.pathFinder.filters")}</TableHead>
              <TableHead>{t("modules.pathFinder.identifiers")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={5} emptyMessage={t("modules.pathFinder.noStages")}>
            {shown.flatMap(({ id, name, description, end, touchpoints }) =>
              touchpoints.map((point, index) => (
                <TableRow key={`${id}/${point.id}`}>
                  <TableCell>
                    {index === 0 && (
                      <>
                        <strong>{name}</strong>
                        {description && <p>{description}</p>}
                        {end && (
                          <p className="text-sm text-text-muted">{t("modules.pathFinder.end")}</p>
                        )}
                        {touchpoints.length > 1 && (
                          <p className="text-sm text-text-muted">
                            {t("modules.pathFinder.pattern", {
                              pattern: `(${touchpoints.map((_, index) => index + 1).join(` ${t("modules.pathFinder.or")} `)})`,
                            })}
                          </p>
                        )}
                      </>
                    )}
                  </TableCell>
                  <TableCell>
                    {index > 0 && (
                      <p className="text-sm text-text-muted">{t("modules.pathFinder.or")}</p>
                    )}
                    {t(`modules.pathFinder.touchpoints.${point.type}`)}
                  </TableCell>
                  <TableCell>
                    {display.getModulePlural(point.module)}
                    <p className="text-sm text-text-muted">
                      {point.layout
                        ? display.getLayoutLabel(
                            point.module,
                            modules[point.module]?.layouts.find(({ id }) => id === point.layout)
                              ?.name ?? point.layout,
                          )
                        : t("modules.pathFinder.anyLayout")}
                    </p>
                  </TableCell>
                  <TableCell>
                    {point.criteria ? condition(point.module, point.criteria) : "—"}
                  </TableCell>
                  <TableCell>
                    {point.identifiers
                      .map((field) =>
                        field === "id"
                          ? t("modules.pathFinder.recordId")
                          : fieldLabel(point.module, field),
                      )
                      .join(", ")}
                  </TableCell>
                </TableRow>
              )),
            )}
          </TableBody>
        </Table>
      ) : (
        children
      )}
    </section>
  );
}
