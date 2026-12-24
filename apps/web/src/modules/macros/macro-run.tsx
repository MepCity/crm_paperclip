"use client";

import { isAppError } from "@crm/core/errors";
import { formatNumber } from "@crm/core/format";
import type { MacroAction } from "@crm/core/macros/model";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import type { MacroPort, ShownRun, ShownRunRecord } from "./port";

const POLL_MS = 1_500;
const isUnderWay = (run: ShownRun | null) => run?.status === "queued" || run?.status === "running";

/** How far a run is and what became of each record. It goes on without this window. */
export function MacroRunView({
  port,
  orgSlug,
  module,
  id,
  messageOf,
  onFinished,
  onBack,
  onClose,
}: {
  port: MacroPort;
  orgSlug: string;
  module: string;
  id: string;
  messageOf: (failure: unknown) => string;
  onFinished: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [run, setRun] = useState<ShownRun | null>(null);
  const [rows, setRows] = useState<readonly ShownRunRecord[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [pages, setPages] = useState(1);
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const [followed, setFollowed] = useState(false);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      let again = true;
      try {
        // The run first: when it is over, the results read after it are the last ones.
        const current = await port.run(id);
        const found: ShownRunRecord[] = [];
        let after: number | null = 0;
        for (let page = 0; page < pages && after !== null; page++) {
          const { data, next } = await port.records(id, after);
          found.push(...data);
          after = next;
        }
        if (!live) return;
        setRun(current);
        setRows(found);
        setHasMore(after !== null);
        setError("");
        again = isUnderWay(current);
        if (again) setFollowed(true);
      } catch (failure) {
        if (!live) return;
        // A lost connection is asked again; a run that is gone does not come back.
        again = !(isAppError(failure) && failure.code === "not_found");
        setError(messageOf(failure));
      }
      if (live && again) timer = setTimeout(read, POLL_MS);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [port, id, messageOf, pages]);
  const over = run !== null && !isUnderWay(run);
  // Once: whoever is told reads the records again and hands down a new function each time.
  const told = useRef(false);
  useEffect(() => {
    if (!over || !followed || told.current) return;
    told.current = true;
    onFinished();
  }, [over, followed, onFinished]);

  const number = (value: number) => formatNumber(value, format);
  return (
    <>
      <div className="space-y-4 overflow-y-auto">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {!run && !error ? <Spinner /> : null}
        {run ? (
          <div role="status" className="space-y-1 rounded-md border border-border bg-bg p-3">
            <p className="font-semibold">
              {run.macroName}: {t(`macros.status.${run.status}`)}
            </p>
            {run.stopReason ? <p>{t(`macros.stopped.${run.stopReason}`)}</p> : null}
            <p className="text-sm">
              {t("macros.run.counts", {
                settled: number(run.counts.total - run.counts.waiting),
                total: number(run.counts.total),
                problems: number(run.counts.withProblems),
              })}
            </p>
            {isUnderWay(run) ? (
              <p className="text-sm text-text-muted">{t("macros.run.goesOn")}</p>
            ) : null}
          </div>
        ) : null}
        {run && rows.length ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 pr-4 font-semibold">{t("macros.run.record")}</th>
                <th className="py-2 font-semibold">{t("macros.run.results")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.position} className="border-b border-border align-top">
                  <td className="py-2 pr-4">
                    {row.record ? (
                      <Link href={moduleRecordPath(orgSlug, module, row.record.id)}>
                        {row.record.name || row.record.id}
                      </Link>
                    ) : (
                      <span className="text-text-muted">{t("macros.run.hidden")}</span>
                    )}
                  </td>
                  <td className="py-2">
                    <Results row={row} kinds={run.kinds} isOver={!isUnderWay(run)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {hasMore ? (
          <Button variant="secondary" onPress={() => setPages(pages + 1)}>
            {t("macros.run.more")}
          </Button>
        ) : null}
      </div>
      <div className="flex justify-end gap-3">
        {isUnderWay(run) ? (
          <Button
            variant="secondary"
            isPending={stopping}
            onPress={() => {
              setStopping(true);
              port
                .stop(id)
                .then(setRun, (failure) => setError(messageOf(failure)))
                .finally(() => setStopping(false));
            }}
          >
            {t("macros.run.stop")}
          </Button>
        ) : (
          <Button variant="secondary" onPress={onBack}>
            {t("macros.run.all")}
          </Button>
        )}
        <Button onPress={onClose}>{t("common.actions.close")}</Button>
      </div>
    </>
  );
}

function Results({
  row,
  kinds,
  isOver,
}: {
  row: ShownRunRecord;
  kinds: readonly MacroAction["kind"][];
  isOver: boolean;
}) {
  const t = useUiTranslations();
  if (!row.settled && !row.results.some(Boolean))
    return (
      <span className="text-text-muted">
        {t(isOver ? "macros.run.left" : "macros.run.waiting")}
      </span>
    );
  return (
    <ul className="space-y-1">
      {kinds.map((kind, index) => {
        const result = row.results[index];
        const mail = kind === "email" && result?.state === "done" ? row.mail : null;
        const said = !result
          ? t("macros.run.waiting")
          : mail
            ? t(`macros.mail.${mail.state}`)
            : result.reason
              ? t(`macros.reasons.${result.reason}`)
              : t("macros.run.done");
        const bad = result?.state === "refused" || mail?.state === "not_sent";
        const sameKind = kinds.filter((other) => other === kind).length > 1;
        const count = kinds.slice(0, index + 1).filter((other) => other === kind).length;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: the actions of a run never move
          <li key={index} className={bad ? "text-danger" : undefined}>
            {t(`macros.kinds.${kind}`)}
            {sameKind ? ` ${count}` : ""}: {said}
          </li>
        );
      })}
    </ul>
  );
}
