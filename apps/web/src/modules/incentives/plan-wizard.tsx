"use client";

import type { HistoryLine, PlanChoices, PlanView } from "@crm/core/incentives";
import {
  PLAN_STEPS,
  type PlanInput,
  type PlanStep,
  planProblems,
} from "@crm/core/incentives/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, panelClass } from "@/modules/functions/shared";
import { activatePlan, savePlan } from "./actions";
import { useAudience } from "./audience";
import { HistoryList } from "./commission-dialog";
import { newPlan } from "./plan-draft";
import {
  AdjustmentStep,
  ApprovalStep,
  CalendarStep,
  DetailsStep,
  EventStep,
  RecipientsStep,
  StructureStep,
} from "./plan-steps";
import { StepSummary } from "./plan-summary";
import { Heading, PlanBadge, Refusal, useIncentiveText, useProblemText } from "./shared";
import { areaPath } from "./tabs";

/** Steps whose answers a running plan has promised. */
const LOCKED: readonly PlanStep[] = ["event", "adjustment", "structure"];

/**
 * The seven steps of a plan. A draft can be left at any of them; a running plan shows its rules
 * and lets only its people, its approval and its end be changed.
 */
export function PlanWizard({
  orgSlug,
  plan: stored,
  choices,
}: {
  orgSlug: string;
  plan: (PlanView & { history: HistoryLine[] }) | null;
  choices: PlanChoices;
}) {
  const { t } = useIncentiveText(choices.currency);
  const problemText = useProblemText();
  const router = useRouter();
  const area = areaPath(orgSlug, useAudience());
  const list = `${area}?tab=plans`;
  const [plan, setPlan] = useState<PlanInput>(() => {
    if (!stored) return newPlan(choices);
    const { id: _id, version: _version, state: _state, history: _history, ...input } = stored;
    return input;
  });
  /** The draft may have been stored for the first time here. */
  const [known, setKnown] = useState(stored ? { id: stored.id, version: stored.version } : null);
  const [step, setStep] = useState<PlanStep>("details");
  const [asked, setAsked] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [overlaps, setOverlaps] = useState<string[]>([]);
  const state = stored?.state ?? "draft";
  const draft = state === "draft";
  const ended = state === "ended";
  const locked =
    ended ||
    (!draft &&
      (LOCKED.includes(step) || (step === "recipients" && plan.partners?.kind === "program")));
  const problems = planProblems(plan);
  const at = PLAN_STEPS.indexOf(step);

  const change = (next: PlanInput) => {
    setPlan(next);
    setSaved(false);
  };
  const store = async () => {
    const answer = await savePlan(orgSlug, known?.id ?? null, plan, known?.version).catch(
      () => NO_ANSWER,
    );
    setResult(answer);
    if (!answer.ok) return null;
    setKnown(answer.value);
    return answer.value;
  };
  const save = async () => {
    setPending(true);
    const answer = await store();
    setPending(false);
    setSaved(answer !== null);
    if (!answer) return;
    if (stored) router.refresh();
    // The address names the plan from now on, so a reload finds it again.
    else window.history.replaceState(null, "", `${area}/plans/${answer.id}`);
  };
  const activate = async (overlap: boolean) => {
    setAsked(true);
    if (Object.keys(problems).length) return;
    setPending(true);
    const answer = await store();
    if (answer) {
      const started = await activatePlan(orgSlug, answer.id, plan.name, overlap).catch(
        () => NO_ANSWER,
      );
      setResult(started);
      if (started.ok) {
        setOverlaps(started.value);
        if (!started.value.length) router.push(list);
      }
    }
    setPending(false);
  };
  const props = { plan, choices, onChange: change };
  return (
    <section aria-label={stored ? stored.name : t("incentives.wizard.new")} className={panelClass}>
      <div className="flex flex-wrap items-center gap-4">
        <h2 className="text-xl font-semibold text-text">
          {stored ? t("incentives.wizard.edit", { name: stored.name }) : t("incentives.wizard.new")}
        </h2>
        <PlanBadge state={state} />
        <span className="ml-auto">
          <Link href={list}>{t("incentives.wizard.toList")}</Link>
        </span>
      </div>
      <div className="grid gap-8 lg:grid-cols-[16rem_1fr]">
        <nav aria-label={t("incentives.wizard.steps")}>
          <ol className="space-y-1">
            {PLAN_STEPS.map((one, index) => (
              <li key={one}>
                <button
                  type="button"
                  aria-current={one === step ? "step" : undefined}
                  onClick={() => setStep(one)}
                  className={`w-full rounded-md px-3 py-2 text-left text-md ${one === step ? "bg-surface-hover font-semibold text-text" : "text-text-muted hover:bg-surface-hover"}`}
                >
                  {index + 1}. {t(`incentives.steps.${one}`)}
                  {asked && problems[one] && (
                    <span className="text-danger" aria-hidden>
                      {" •"}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div className="min-w-0 space-y-6">
          <Heading title={t(`incentives.steps.${step}`)} />
          {locked ? (
            <>
              {!ended && (
                <p className="text-sm text-text-muted">{t("incentives.wizard.running")}</p>
              )}
              <StepSummary step={step} plan={plan} choices={choices} />
            </>
          ) : step === "details" ? (
            <DetailsStep {...props} fixed={!draft} />
          ) : step === "event" ? (
            <EventStep {...props} />
          ) : step === "adjustment" ? (
            <AdjustmentStep {...props} />
          ) : step === "structure" ? (
            <StructureStep {...props} />
          ) : step === "recipients" ? (
            <RecipientsStep {...props} fixed={!draft} />
          ) : step === "approval" ? (
            <ApprovalStep {...props} />
          ) : (
            <CalendarStep {...props} fixed={!draft} />
          )}
          {step === "calendar" && (
            <section aria-label={t("incentives.wizard.review")} className="space-y-5">
              <Heading title={t("incentives.wizard.review")} />
              {PLAN_STEPS.filter((one) => one !== "calendar").map((one) => (
                <section key={one} className="space-y-2">
                  <h4 className="font-semibold text-text">{t(`incentives.steps.${one}`)}</h4>
                  <StepSummary step={one} plan={plan} choices={choices} />
                </section>
              ))}
            </section>
          )}
          {asked && Object.keys(problems).length > 0 && (
            <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
              <p className="font-semibold">{t("incentives.problems.title")}</p>
              <ul className="list-disc pl-5">
                {PLAN_STEPS.flatMap((one) =>
                  (problems[one] ?? []).map((code) => (
                    <li key={`${one} ${code}`}>
                      {t(`incentives.steps.${one}`)}: {problemText(code)}
                    </li>
                  )),
                )}
              </ul>
            </div>
          )}
          <Refusal result={result} />
          {saved && <p role="status">{t("incentives.wizard.saved")}</p>}
          <div className="flex flex-wrap items-center gap-3">
            {at > 0 && (
              <Button variant="secondary" onPress={() => setStep(PLAN_STEPS[at - 1] ?? step)}>
                {t("incentives.wizard.back")}
              </Button>
            )}
            {at < PLAN_STEPS.length - 1 && (
              <Button
                variant={draft ? "primary" : "secondary"}
                onPress={() => setStep(PLAN_STEPS[at + 1] ?? step)}
              >
                {t("incentives.wizard.next")}
              </Button>
            )}
            {!ended && (
              <Button
                variant={draft ? "secondary" : "primary"}
                isPending={pending}
                isDisabled={!plan.name.trim()}
                onPress={() => void save()}
              >
                {t(draft ? "incentives.wizard.saveDraft" : "incentives.wizard.save")}
              </Button>
            )}
            {draft && step === "calendar" && (
              <Button isPending={pending} onPress={() => void activate(false)}>
                {t("incentives.wizard.activate")}
              </Button>
            )}
          </div>
          {draft && step === "calendar" && (
            <p className="text-sm text-text-muted">{t("incentives.wizard.activateHelp")}</p>
          )}
          {stored && stored.history.length > 0 && (
            <section aria-label={t("incentives.commission.history")} className="space-y-2">
              <Heading title={t("incentives.commission.history")} />
              <HistoryList history={stored.history} currency={choices.currency} />
            </section>
          )}
        </div>
      </div>
      {overlaps.length > 0 && (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => {
            if (!open) setOverlaps([]);
          }}
          title={t("incentives.wizard.overlapTitle")}
          message={t("incentives.wizard.overlap", { names: overlaps.join(", ") })}
          confirmLabel={t("incentives.wizard.overlapConfirm")}
          cancelLabel={t("common.actions.cancel")}
          onConfirm={() => activate(true)}
        />
      )}
    </section>
  );
}
