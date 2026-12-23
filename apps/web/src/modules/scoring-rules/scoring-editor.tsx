"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  isCustomSignal,
  MAX_POINTS,
  PEOPLE_MODULES,
  SCORING_SIGNALS,
  type ScoringModule,
  type ScoringRule,
  type ScoringRuleInput,
  type ScoringSignal,
} from "@crm/core/records/scoring";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { CriteriaRows, withRow } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, Labeled, WholeNumber } from "@/modules/automation-rules/controls";
import {
  type ConditionDraft,
  conditionCriteria,
  conditionDraft,
  newKey,
} from "@/modules/automation-rules/draft";
import type { Named } from "@/modules/automation-rules/types";
import {
  cloneScoringRule,
  deleteScoringRule,
  runScoringRule,
  type SaveResult,
  saveScoringRule,
} from "./actions";
import { Problems } from "./problems";
import { RuleQuestion, RunState, useProgress } from "./scoring-list";

interface FieldRule {
  id: string;
  condition: ConditionDraft;
  points: number | null;
}
interface SignalRule {
  id: string;
  signal: ScoringSignal;
  points: number | null;
}
const EMPTY: ConditionDraft = { all: false, rows: [], pattern: "" };

export function ScoringEditor({
  orgSlug,
  module,
  fields,
  users,
  raised = [],
  rule,
  start,
}: {
  orgSlug: string;
  module: ScoringModule;
  /** Fields that a condition may ask about. */
  fields: readonly FieldDefinition[];
  users: readonly Named[];
  /** Signals of the administrator's own (ADR 0039); a rule can count them as well. */
  raised?: readonly { id: ScoringSignal; label: string }[];
  rule?: ScoringRule;
  start?: { name: string; description: string };
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const people = PEOPLE_MODULES.has(module);
  const [head, setHead] = useState({
    name: rule?.name ?? start?.name ?? "",
    description: rule?.description ?? start?.description ?? "",
    active: rule?.active ?? true,
  });
  const [fieldRules, setFieldRules] = useState<readonly FieldRule[]>(
    () =>
      rule?.fieldRules.map(({ id, criteria, points }) => ({
        id,
        points,
        condition: conditionDraft(criteria),
      })) ?? [{ id: newKey(), points: null, condition: withRow(EMPTY) }],
  );
  const [signalRules, setSignalRules] = useState<readonly SignalRule[]>(rule?.signalRules ?? []);
  const [result, setResult] = useState<SaveResult | null>(null);
  const [calling, setCalling] = useState(false);
  const [refreshing, refresh] = useTransition();
  const busy = calling || refreshing;
  const values = [head, fieldRules, signalRules];
  const [changed, keep] = useChanged(values);
  const unsaved = useUnsavedChanges(changed);
  const [asked, setAsked] = useState<"delete" | "run" | null>(null);
  const list = `/crm/${orgSlug}/settings/scoring-rules`;
  useProgress(rule ? [rule] : []);

  const run = async (work: () => Promise<SaveResult>, done: (id: string) => void) => {
    setCalling(true);
    setResult(null);
    const outcome = await work().catch(
      (): SaveResult => ({ status: "error", message: t("scoring.error") }),
    );
    setCalling(false);
    setResult(outcome);
    if (outcome.status === "success") done(outcome.id);
  };
  const setRule = (id: string, patch: Partial<FieldRule>) =>
    setFieldRules(fieldRules.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  const setSignal = (id: string, patch: Partial<SignalRule>) =>
    setSignalRules(signalRules.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  const signals: readonly { id: ScoringSignal; label: string }[] = [
    ...SCORING_SIGNALS.map((id) => ({ id, label: t(`scoring.signals.${id}`) })),
    ...raised,
    // A rule can outlive its signal; the choice stays readable until somebody changes it.
    ...signalRules
      .filter(({ signal }) => isCustomSignal(signal) && !raised.some(({ id }) => id === signal))
      .map(({ signal }) => ({ id: signal, label: t("scoring.deletedSignal") })),
  ];
  const free = signals.filter(({ id }) => !signalRules.some((item) => item.signal === id));
  const place = (path: string) => {
    const [part, index] = path.split(".");
    const count = Number(index) + 1;
    if (!count) return undefined;
    if (part === "fieldRules") return t("scoring.fieldRule", { count });
    return part === "signalRules" ? t("scoring.signal", { count }) : undefined;
  };
  const save = () =>
    run(
      () =>
        saveScoringRule(
          orgSlug,
          {
            ...head,
            module,
            fieldRules: fieldRules.map(({ id, condition, points }) => ({
              id,
              points,
              criteria: conditionCriteria(condition),
            })),
            signalRules,
          } as ScoringRuleInput,
          rule && { id: rule.id, revision: rule.revision },
        ),
      (id) => {
        keep(values);
        if (rule) refresh(() => router.refresh());
        else void unsaved.settle().then(() => router.replace(`${list}/${id}`));
      },
    );
  const title = head.name || t("scoring.unnamed");
  return (
    <section
      aria-label={title}
      className="min-h-screen space-y-6 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {unsaved.dialog}
      <Link href={list}>{t("scoring.back")}</Link>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-xl font-semibold text-text">
          {title}
          <span className="ml-3 text-md font-normal text-text-muted">
            {display.getModulePlural(module)}
          </span>
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {rule && (
            <>
              <Button
                variant="secondary"
                isDisabled={
                  busy || changed || !rule.active || Boolean(rule.run && !rule.run.finishedAt)
                }
                onPress={() => setAsked("run")}
              >
                {t("scoring.run")}
              </Button>
              <Button
                variant="secondary"
                isDisabled={busy}
                onPress={() =>
                  leaveOpenForms(() =>
                    run(
                      () => cloneScoringRule(orgSlug, rule.id),
                      (id) => router.push(`${list}/${id}`),
                    ),
                  )
                }
              >
                {t("scoring.clone")}
              </Button>
              <Button variant="secondary" isDisabled={busy} onPress={() => setAsked("delete")}>
                {t("scoring.delete")}
              </Button>
            </>
          )}
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={() => leaveOpenForms(() => router.push(list))}
          >
            {t("scoring.cancel")}
          </Button>
          <Button isDisabled={busy} onPress={save}>
            {busy ? t("scoring.saving") : t("scoring.save")}
          </Button>
        </div>
      </div>
      <Problems state={result} place={place} />
      {result?.status === "success" && rule && (
        <p role="status" className="text-sm text-text">
          {t("scoring.saved")}
        </p>
      )}
      <p className="text-sm text-text-muted">
        {t("scoring.runHint")} {rule && <RunState rule={rule} />}
      </p>
      <div className="flex flex-wrap items-end gap-4">
        <Labeled label={t("scoring.name")}>
          <input
            className={`${controlClass} w-72`}
            maxLength={25}
            value={head.name}
            onChange={(event) => setHead({ ...head, name: event.target.value })}
          />
        </Labeled>
        <Labeled label={t("scoring.description")}>
          <input
            className={`${controlClass} w-96 max-w-full`}
            maxLength={500}
            value={head.description}
            onChange={(event) => setHead({ ...head, description: event.target.value })}
          />
        </Labeled>
        <Switch
          label={t("scoring.active")}
          isSelected={head.active}
          onChange={(active) => setHead({ ...head, active })}
        />
      </div>
      <h3 className="text-lg font-semibold text-text">{t("scoring.fieldRules")}</h3>
      <p className="text-sm text-text-muted">{t("scoring.fieldRulesHint")}</p>
      {fieldRules.map((item, index) => {
        const count = index + 1;
        const label = t("scoring.fieldRule", { count });
        return (
          <section
            key={item.id}
            aria-label={label}
            className="space-y-4 rounded-lg border border-border p-5"
          >
            <div className="flex items-center gap-2">
              <h4 className="grow text-md font-semibold text-text">{label}</h4>
              <Button
                variant="ghost"
                aria-label={t("scoring.removeFieldRule", { count })}
                onPress={() => setFieldRules(fieldRules.filter(({ id }) => id !== item.id))}
              >
                {t("criteria.remove")}
              </Button>
            </div>
            <CriteriaRows
              choices={{ module, fields, users }}
              draft={item.condition}
              onChange={(condition) => setRule(item.id, { condition })}
            />
            <div className="flex items-end gap-3">
              <WholeNumber
                label={t("scoring.points")}
                min={-MAX_POINTS}
                value={item.points}
                onChange={(points) => setRule(item.id, { points })}
              />
              <span className="pb-2 text-sm text-text-muted">{t("scoring.pointsHint")}</span>
            </div>
          </section>
        );
      })}
      <Button
        variant="secondary"
        isDisabled={fieldRules.length >= 30}
        onPress={() =>
          setFieldRules([...fieldRules, { id: newKey(), points: null, condition: withRow(EMPTY) }])
        }
      >
        {t("scoring.addFieldRule")}
      </Button>
      {people && (
        <>
          <h3 className="text-lg font-semibold text-text">{t("scoring.signalRules")}</h3>
          <p className="text-sm text-text-muted">{t("scoring.signalRulesHint")}</p>
          {signalRules.map((item, index) => {
            const count = index + 1;
            return (
              <div key={item.id} className="flex flex-wrap items-end gap-3">
                <Choice
                  label={t("scoring.signal", { count })}
                  value={item.signal}
                  options={signals.filter(
                    (signal) => signal.id === item.signal || free.includes(signal),
                  )}
                  onChange={(signal) => setSignal(item.id, { signal })}
                />
                <WholeNumber
                  label={t("scoring.signalPoints", { count })}
                  min={-MAX_POINTS}
                  value={item.points}
                  onChange={(points) => setSignal(item.id, { points })}
                />
                <Button
                  variant="ghost"
                  aria-label={t("scoring.removeSignalRule", { count })}
                  onPress={() => setSignalRules(signalRules.filter(({ id }) => id !== item.id))}
                >
                  {t("criteria.remove")}
                </Button>
              </div>
            );
          })}
          <Button
            variant="secondary"
            isDisabled={!free.length}
            onPress={() => {
              const [signal] = free;
              if (signal)
                setSignalRules([...signalRules, { id: newKey(), signal: signal.id, points: null }]);
            }}
          >
            {t("scoring.addSignalRule")}
          </Button>
        </>
      )}
      <RuleQuestion
        asked={rule && asked ? { kind: asked, rule } : null}
        onClose={() => setAsked(null)}
        onConfirm={({ kind, rule: { id } }) =>
          kind === "run"
            ? run(
                () => runScoringRule(orgSlug, id),
                () => refresh(() => router.refresh()),
              )
            : run(
                () => deleteScoringRule(orgSlug, id),
                () => void unsaved.settle().then(() => router.push(list)),
              )
        }
      />
    </section>
  );
}
