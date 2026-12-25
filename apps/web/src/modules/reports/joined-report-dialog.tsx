"use client";

import type { JoinedReportPart } from "@crm/core/definitions";
import { useEffect, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import type { ReportBuilderActions } from "./report-actions";
import { OrderedRows } from "./report-settings";

type Source = { id: string; name: string };
type Row = { key: string; part: JoinedReportPart | null; selecting: boolean };

export function JoinedReportDialog({
  first,
  parts,
  actions,
  onDone,
  onClose,
}: {
  first: JoinedReportPart;
  parts?: readonly JoinedReportPart[] | undefined;
  actions: Required<Pick<ReportBuilderActions, "joinedSources" | "joinedSource">>;
  onDone(parts: readonly JoinedReportPart[]): void;
  onClose(): void;
}) {
  const t = useUiTranslations();
  const module = first.module;
  const list = actions.joinedSources;
  const [sources, setSources] = useState<readonly Source[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [head, setHead] = useState<Row>({ key: "first", part: first, selecting: false });
  const [rows, setRows] = useState<readonly Row[]>(() =>
    parts
      ? parts.slice(1).map((part, index) => ({ key: String(index), part, selecting: false }))
      : [{ key: "0", part: null, selecting: true }],
  );
  useEffect(() => {
    let active = true;
    list(module).then(
      (result) => {
        if (!active) return;
        if (result.ok) setSources(result.value);
        else setFailed(true);
        setLoading(false);
      },
      () => {
        if (!active) return;
        setFailed(true);
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [list, module]);

  const change = (key: string, patch: Partial<Row>) => {
    if (key === head.key) setHead((row) => ({ ...row, ...patch }));
    else setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };
  const allRows = [head, ...rows];
  const chosen = allRows.flatMap(({ part }) => (part ? [part] : []));
  const complete = allRows.every(({ part, selecting }) => part && !selecting);
  const changed = JSON.stringify(parts) !== JSON.stringify(chosen);
  const title = t(parts ? "reports.joined.edit" : "reports.joined.create");
  const nameOf = (row: Row) => row.part?.name ?? t("reports.joined.placeholder");
  const available = (row: Row) =>
    sources.filter(({ id }) =>
      allRows.every((other) => other === row || other.part?.sourceId !== id),
    );

  async function pick(row: Row, id: string) {
    if (!id || busy) return;
    if (id === row.part?.sourceId) {
      change(row.key, { selecting: false });
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const result = await actions.joinedSource(module, id);
      if (result.ok) change(row.key, { part: result.value, selecting: false });
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function reportRow(row: Row, slot: number) {
    const label = t("reports.joined.slot", { count: slot });
    const options = available(row);
    const choosing = row.selecting || (!parts && slot !== 1);
    const selected = parts && row.selecting ? "" : (row.part?.sourceId ?? "");
    return (
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="shrink-0 font-semibold">{label}</span>
        {choosing ? (
          <select
            className={`${controlClass} min-w-32 flex-1`}
            aria-label={label}
            disabled={loading || busy}
            value={selected}
            onChange={(event) => void pick(row, event.target.value)}
          >
            <option value="" disabled>
              {t("reports.joined.placeholder")}
            </option>
            {selected && !options.some(({ id }) => id === selected) && (
              <option value={selected}>{row.part?.name}</option>
            )}
            {options.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        ) : (
          <>
            <span className="min-w-32 flex-1 break-words">{nameOf(row)}</span>
            {parts && (
              <Button
                variant="ghost"
                size="compact"
                className="text-primary underline underline-offset-2"
                isDisabled={busy || loading}
                onPress={() => change(row.key, { selecting: true })}
              >
                {t("reports.joined.change")}
              </Button>
            )}
          </>
        )}
        {slot > 1 && rows.length === 2 && (
          <Button
            variant="icon"
            aria-label={t("reports.joined.remove", { count: slot })}
            isDisabled={busy}
            onPress={() => setRows((current) => current.filter(({ key }) => key !== row.key))}
          >
            <Icons.close className="size-4" aria-hidden />
          </Button>
        )}
      </div>
    );
  }

  return (
    <DialogFrame title={title} onClose={onClose}>
      <p>{t("reports.joined.description")}</p>
      <div className="space-y-2">
        <div className="rounded-md border border-border px-3 py-2">{reportRow(head, 1)}</div>
        <OrderedRows
          items={rows}
          itemKey={(row) => row.key}
          name={nameOf}
          onChange={(next) => !busy && setRows(next)}
          reorder={rows.length === 2}
          handleLabel={(_, index) => t("reports.joined.move", { count: index + 2 })}
          renderItem={(row, index) => reportRow(row, index + 2)}
        />
      </div>
      <div>
        {rows.length < 2 ? (
          <Button
            variant="ghost"
            size="compact"
            className="text-primary underline underline-offset-2"
            isDisabled={!complete || busy || loading}
            onPress={() =>
              setRows([...rows, { key: crypto.randomUUID(), part: null, selecting: true }])
            }
          >
            {t("reports.joined.add")}
          </Button>
        ) : (
          <p className="text-text-muted">{t("reports.joined.limit")}</p>
        )}
      </div>
      <Alert variant="warning">{t("reports.joined.categoryNote")}</Alert>
      {failed && (
        <p role="alert" className="text-danger">
          {t("reports.actionError")}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button isDisabled={busy || !complete || !changed} onPress={() => onDone(chosen)}>
          {t("reports.builder.done")}
        </Button>
      </div>
    </DialogFrame>
  );
}
