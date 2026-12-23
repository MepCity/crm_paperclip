"use client";

import type { CircuitRun, CircuitStep, StepStatus } from "@crm/core/circuits/model";
import { formatDateTime } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, panelClass } from "@/modules/functions/shared";
import { loadCircuitRun, rerunCircuit, retryCircuitRun, stopCircuitRun } from "./actions";
import { CircuitDrawing } from "./drawing";
import { CircuitProblem, RunBadge, useDuration } from "./shared";

function Data({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-semibold text-text">{label}</h4>
      <pre className="max-h-60 overflow-auto rounded-md bg-surface-hover p-3 text-sm text-text">
        {JSON.stringify(value ?? null, null, 2)}
      </pre>
    </div>
  );
}

function StepRow({
  orgSlug,
  step,
  name,
  nameOf,
  readable,
}: {
  orgSlug: string;
  step: CircuitStep;
  name: string;
  nameOf: (id: string) => string;
  readable: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const duration = useDuration();
  const settings = `/crm/${orgSlug}/settings`;
  return (
    <li className="rounded-md border border-border">
      <details>
        <summary className="flex cursor-pointer flex-wrap items-center gap-3 px-3 py-2 text-md text-text">
          <span className="text-text-muted">{step.number}.</span>
          <span className="font-semibold">{name}</span>
          <span>{t(`circuits.step.${step.status}`)}</span>
          {step.attempt > 1 && (
            <span className="text-sm text-text-muted">
              {t("circuits.attempt", { count: step.attempt })}
            </span>
          )}
          {step.within !== null && (
            <span className="text-sm text-text-muted">
              {t("circuits.within", { number: step.within, count: (step.item ?? 0) + 1 })}
            </span>
          )}
          <span className="ml-auto text-sm text-text-muted">
            {formatDateTime(step.createdAt, format)} {duration(step.createdAt, step.finishedAt)}
          </span>
        </summary>
        <div className="space-y-3 border-t border-border p-3 text-sm text-text">
          {step.reason && (
            <p className="text-danger">
              {t(`circuits.reason.${step.reason}`)} {step.message}
            </p>
          )}
          {step.dueAt && step.status !== "done" && (
            <p>{t("circuits.goesOnAt", { time: formatDateTime(step.dueAt, format) })}</p>
          )}
          {step.nextState && <p>{t("circuits.wentTo", { name: nameOf(step.nextState) })}</p>}
          {step.childRunId && (
            <Link href={`${settings}/circuits/runs/${step.childRunId}`}>
              {t("circuits.openInner")}
            </Link>
          )}
          {readable && <Data label={t("circuits.input")} value={step.input} />}
          {readable && step.status === "done" && (
            <Data label={t("circuits.output")} value={step.output} />
          )}
        </div>
      </details>
    </li>
  );
}

/** What one run did, state by state; it looks again by itself while the run goes on. */
export function CircuitRunView({
  orgSlug,
  run: first,
  users,
}: {
  orgSlug: string;
  run: CircuitRun;
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const duration = useDuration();
  const [run, setRun] = useState(first);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const running = run.status === "running";
  const page = `/crm/${orgSlug}/settings/circuits`;

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadCircuitRun(orgSlug, first.id)
        .then((answer) => {
          if (answer.ok) setRun(answer.value);
        })
        .catch(() => {});
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [running, orgSlug, first.id]);

  const steer = async (call: typeof stopCircuitRun) => {
    setBusy(true);
    const answer = await call(orgSlug, run.id).catch(() => NO_ANSWER);
    setBusy(false);
    setResult(answer);
    if (answer.ok) setRun(answer.value);
  };
  const { states } = run.definition;
  const nameOf = (id: string) => states.find((state) => state.id === id)?.name ?? id;
  // The last visit of a state is what its box shows.
  const progress = new Map<string, StepStatus>(run.log.map((step) => [step.stateId, step.status]));
  const steps = selected ? run.log.filter(({ stateId }) => stateId === selected) : run.log;
  const person = (id: string) =>
    users.find((user) => user.id === id)?.name ?? t("automation.unknown");
  return (
    <section aria-label={run.circuitName} className={panelClass}>
      <Link href={`${page}/runs`}>{t("circuits.backToRuns")}</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold text-text">
          {run.name ? `${run.circuitName}: ${run.name}` : run.circuitName}
        </h2>
        <RunBadge status={run.status} />
        <div className="grow" />
        <Button variant="secondary" onPress={() => router.push(`${page}/${run.circuitId}`)}>
          {t("circuits.open")}
        </Button>
        {run.parentRunId ? (
          <Link href={`${page}/runs/${run.parentRunId}`}>{t("circuits.openOuter")}</Link>
        ) : (
          <>
            {running && (
              <Button variant="danger" isDisabled={busy} onPress={() => setStopping(true)}>
                {t("circuits.stop")}
              </Button>
            )}
            {run.readable && (run.status === "failed" || run.status === "stopped") && (
              <Button isDisabled={busy} onPress={() => steer(retryCircuitRun)}>
                {t("circuits.retry")}
              </Button>
            )}
            {run.readable && !running && (
              <Button
                variant="secondary"
                isDisabled={busy}
                onPress={async () => {
                  setBusy(true);
                  const answer = await rerunCircuit(orgSlug, run.id).catch(() => NO_ANSWER);
                  setBusy(false);
                  setResult(answer);
                  if (answer.ok) router.push(`${page}/runs/${answer.value}`);
                }}
              >
                {t("circuits.rerun")}
              </Button>
            )}
          </>
        )}
      </div>
      <CircuitProblem result={result} definition={run.definition} />
      <p className="text-sm text-text-muted">
        {t(`circuits.source.${run.source}`)} · {t("circuits.as", { name: person(run.userId) })} ·{" "}
        {formatDateTime(run.createdAt, format)}
        {run.finishedAt && ` · ${duration(run.createdAt, run.finishedAt)}`}
        {run.stoppedBy && ` · ${t("circuits.stoppedBy", { name: person(run.stoppedBy) })}`}
      </p>
      <p role="status" className="text-md text-danger">
        {run.reason && `${t(`circuits.reason.${run.reason}`)} ${run.message ?? ""}`}
      </p>
      {!run.readable && <p className="text-md text-text">{t("circuits.hidden")}</p>}
      <CircuitDrawing
        definition={run.definition}
        progress={progress}
        selected={selected}
        onSelect={(id) => setSelected(id === selected ? null : id)}
      />
      <section aria-label={t("circuits.log")} className="space-y-3">
        <div className="flex items-center gap-3">
          <h3 className="text-lg font-semibold text-text">
            {selected ? t("circuits.logOf", { name: nameOf(selected) }) : t("circuits.log")}
          </h3>
          {selected && (
            <Button variant="ghost" size="sm" onPress={() => setSelected(null)}>
              {t("circuits.wholeLog")}
            </Button>
          )}
        </div>
        <ol className="space-y-2">
          {steps.map((step) => (
            <StepRow
              key={step.id}
              orgSlug={orgSlug}
              step={step}
              name={nameOf(step.stateId)}
              nameOf={nameOf}
              readable={run.readable}
            />
          ))}
        </ol>
      </section>
      {run.readable && (
        <div className="grid gap-4 md:grid-cols-2">
          <Data label={t("circuits.input")} value={run.input} />
          <Data label={t("circuits.output")} value={run.output} />
        </div>
      )}
      <ConfirmDialog
        tone="danger"
        isOpen={stopping}
        title={t("circuits.stopTitle")}
        message={t("circuits.stopText")}
        confirmLabel={t("circuits.stop")}
        cancelLabel={t("automation.cancel")}
        onOpenChange={setStopping}
        onConfirm={() => steer(stopCircuitRun)}
      />
    </section>
  );
}
