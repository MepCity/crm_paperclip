"use client";

import type { PlanChoices } from "@crm/core/incentives";
import type { PartnerScope, PlanInput, PlanStep, Structure } from "@crm/core/incentives/model";
import type { Criteria } from "@crm/core/records";
import type { ReactNode } from "react";
import { useCriteriaText } from "@/components/records/criteria/criteria-text";
import { accessName } from "@/i18n/access-names";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useIncentiveText } from "./shared";
import { usePathName } from "./use-path-name";

/** What a plan says at one of its steps, in words. */
export function StepSummary({
  step,
  plan,
  choices,
}: {
  step: PlanStep;
  plan: PlanInput;
  choices: PlanChoices;
}) {
  const { t, money, number, range } = useIncentiveText(choices.currency);
  const display = useMetadataDisplayAdapter();
  const pathName = usePathName(choices);
  const { event, adjustment, quota } = plan;
  const fields = choices.modules.find(({ module }) => module === event.module)?.fields ?? [];
  const criteriaText = useCriteriaText(
    event.module,
    fields,
    Object.fromEntries(choices.users.map(({ id, name }) => [id, name])),
  );
  const conditions = (criteria: Criteria | null) =>
    criteria ? (
      <ul>
        {criteriaText(criteria).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    ) : null;
  const fieldName = (name: string | null) => {
    const field = fields.find(({ apiName }) => apiName === name);
    return field ? display.adaptField(event.module, field).label : null;
  };
  const people = (list: readonly { kind: "user" | "role" | "group"; id: string }[]) =>
    list
      .map(({ kind, id }) => {
        const name = choices[`${kind}s`].find((one) => one.id === id)?.name;
        if (!name) return t("incentives.unknown");
        return kind === "user"
          ? name
          : kind === "role"
            ? t("automation.role", { name: accessName(name, t) })
            : t("automation.group", { name });
      })
      .join(", ");
  const partners = (scope: PartnerScope) => {
    if (scope.kind === "companies")
      return scope.companies
        .map(
          (id) =>
            choices.partners?.companies.find((one) => one.id === id)?.name ??
            t("incentives.unknown"),
        )
        .join(", ");
    const program = choices.partners?.programs.find(({ id }) => id === scope.programId);
    if (!program) return null;
    const tiers = program.tiers.filter(({ id }) => scope.tiers.includes(id));
    return tiers.length
      ? `${program.name}: ${tiers.map(({ name }) => name).join(", ")}`
      : program.name;
  };
  const structure = ({ kind, value, amount, tiers }: Structure) => {
    const worth = (one: number | null) =>
      one === null
        ? t("incentives.none")
        : value === "percent"
          ? t("incentives.summary.percent", { value: number(one) })
          : money(one);
    const bound = (one: number) => (quota ? number(one) : money(one));
    return [
      t(`incentives.wizard.kinds.${kind}`),
      ...(kind === "fixed"
        ? [worth(amount)]
        : tiers.map((tier, index) =>
            tier.upTo === null
              ? t(quota ? "incentives.summary.aboveQuota" : "incentives.summary.above", {
                  from: bound(tiers[index - 1]?.upTo ?? 0),
                  value: worth(tier.value),
                })
              : t(quota ? "incentives.summary.upToQuota" : "incentives.summary.upTo", {
                  to: bound(tier.upTo),
                  value: worth(tier.value),
                }),
          )),
    ].join(" · ");
  };
  const rows: [string, ReactNode][] = [];
  if (step === "details")
    rows.push(
      [t("incentives.wizard.name"), plan.name],
      [t("incentives.wizard.code"), plan.code],
      [t("incentives.wizard.description"), plan.description],
      [t("incentives.wizard.type"), t(`incentives.types.${plan.type}`)],
      [t("incentives.wizard.basis"), t(`incentives.bases.${plan.basis}`)],
    );
  if (step === "event")
    rows.push(
      [t("incentives.wizard.module"), display.getModulePlural(event.module)],
      [
        t("incentives.wizard.when"),
        t(
          event.when === "both"
            ? "incentives.wizard.whenBoth"
            : event.when === "create"
              ? "incentives.wizard.whenCreate"
              : "incentives.wizard.whenEdit",
        ),
      ],
      [t("incentives.wizard.criteria"), conditions(event.criteria)],
      [
        t("incentives.wizard.dateField"),
        event.dateField ? fieldName(event.dateField) : t("incentives.wizard.dateMoment"),
      ],
      [
        t("incentives.wizard.recipientField"),
        plan.partners && event.recipientField
          ? pathName(event.module, event.recipientField)
          : fieldName(event.recipientField),
      ],
      plan.basis === "items"
        ? [
            t("incentives.wizard.itemAmount"),
            t(`incentives.wizard.itemAmounts.${event.itemAmount}`),
          ]
        : [t("incentives.wizard.amountField"), fieldName(event.amountField)],
    );
  if (step === "adjustment")
    rows.push(
      [
        t("incentives.wizard.days"),
        t("incentives.summary.window", { days: number(adjustment.days) }),
      ],
      [
        t("incentives.wizard.windowFrom"),
        t(
          adjustment.from === "event"
            ? "incentives.wizard.windowEvent"
            : "incentives.wizard.windowApproval",
        ),
      ],
      [
        t("incentives.wizard.clawback"),
        adjustment.clawback.kind === "criteria" ? (
          <>
            {t("incentives.wizard.clawbackCriteria")}
            {conditions(adjustment.clawback.criteria)}
          </>
        ) : (
          t(
            adjustment.clawback.kind === "unmet"
              ? "incentives.wizard.clawbackUnmet"
              : "incentives.wizard.clawbackNone",
          )
        ),
      ],
      ...(adjustment.clawbackApproval && adjustment.clawback.kind !== "none"
        ? [["", t("incentives.wizard.clawbackApproval")] as [string, ReactNode]]
        : []),
    );
  if (step === "structure") {
    if (quota)
      rows.push(
        [t("incentives.wizard.period"), t(`incentives.wizard.periods.${quota.period}`)],
        [
          t("incentives.wizard.target"),
          quota.target.kind === "forecast"
            ? t("incentives.wizard.targetForecast")
            : quota.target.amount === null
              ? null
              : quota.measure === "amount"
                ? money(quota.target.amount)
                : number(quota.target.amount),
        ],
      );
    for (const [index, set] of plan.sets.entries())
      rows.push([
        plan.basis === "items"
          ? set.name || t("incentives.wizard.set", { number: index + 1 })
          : t("incentives.wizard.kind"),
        <span key="set">
          {structure(set.structure)}
          {plan.basis === "items" && (
            <span className="block text-text-muted">
              {set.products
                ? set.products.map(({ name }) => name).join(", ")
                : t("incentives.wizard.productsRest")}
            </span>
          )}
        </span>,
      ]);
  }
  if (step === "recipients")
    rows.push([
      t("incentives.wizard.recipients"),
      plan.partners ? partners(plan.partners) : people(plan.recipients),
    ]);
  if (step === "approval")
    rows.push(
      [t("incentives.wizard.approvers"), people(plan.approval.steps)],
      ...(plan.approval.steps.length > 1
        ? ([
            [
              t("incentives.wizard.method"),
              t(
                plan.approval.method === "any"
                  ? "incentives.wizard.methodAny"
                  : "incentives.wizard.methodAll",
              ),
            ],
          ] as [string, ReactNode][])
        : []),
      ...(plan.approval.allowSelf
        ? [["", t("incentives.wizard.allowSelf")] as [string, ReactNode]]
        : []),
    );
  if (step === "calendar") rows.push([t("incentives.plans.dates"), range(plan)]);
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[16rem_1fr]">
      {rows.map(([label, value]) => (
        <div key={label || String(value)} className="contents">
          <dt className="text-text-muted">{label}</dt>
          <dd className="text-text">{value || t("incentives.none")}</dd>
        </div>
      ))}
    </dl>
  );
}
