"use client";

import { earningOf } from "@crm/core/incentives/calculate";
import {
  INCENTIVE_LIMITS,
  type PlanInput,
  type PlanSet,
  STRUCTURE_KINDS,
  type Structure,
  structureProblem,
} from "@crm/core/incentives/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TextField } from "@/components/ui/text-field";
import { Choice } from "@/modules/automation-rules/controls";
import { NumberBox } from "./number-box";
import { Heading, useIncentiveText } from "./shared";

/** What a typed figure earns, worked out by the same code that pays. */
function Example({
  structure,
  plan,
  currency,
}: {
  structure: Structure;
  plan: PlanInput;
  currency: string;
}) {
  const { t, money } = useIncentiveText(currency);
  const [base, setBase] = useState<number | null>(null);
  const quantity = plan.type === "quota" && plan.quota?.measure === "quantity";
  if (structureProblem(structure, quantity)) return null;
  const target =
    plan.type !== "quota"
      ? undefined
      : plan.quota?.target.kind === "fixed"
        ? plan.quota.target.amount
        : null;
  // The target of Forecasts differs from person to person.
  if (target === null) return null;
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3">
      <NumberBox
        label={`${t("incentives.wizard.example")}: ${t(
          plan.type === "quota"
            ? "incentives.wizard.exampleQuota"
            : "incentives.wizard.exampleBase",
        )}`}
        value={base}
        onChange={setBase}
      />
      {base !== null && Number.isFinite(base) && (
        <strong className="py-2 text-text" role="status">
          {t("incentives.wizard.exampleResult", {
            amount: money(
              earningOf({ structure, base, places: 2, ...(target ? { target } : {}) }).amount,
            ),
          })}
        </strong>
      )}
    </div>
  );
}

function TierRows({
  structure,
  quota,
  currency,
  onChange,
}: {
  structure: Structure;
  quota: boolean;
  currency: string;
  onChange: (tiers: Structure["tiers"]) => void;
}) {
  const { t, number, money } = useIncentiveText(currency);
  const { tiers } = structure;
  const closed = structure.kind === "tier_prorated" && structure.value === "amount";
  const bound = (value: number) =>
    quota ? t("incentives.summary.percent", { value: number(value) }) : money(value);
  const update = (index: number, changes: Partial<(typeof tiers)[number]>) =>
    onChange(tiers.map((tier, at) => (at === index ? { ...tier, ...changes } : tier)));
  return (
    <div className="space-y-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("incentives.wizard.tierFrom")}</TableHead>
            <TableHead>
              {t(quota ? "incentives.wizard.tierToQuota" : "incentives.wizard.tierTo")}
            </TableHead>
            <TableHead>
              {structure.value === "percent"
                ? t("incentives.wizard.rate")
                : t("incentives.wizard.fixedAmount", { currency })}
            </TableHead>
            <TableHead>
              <span className="sr-only">{t("incentives.wizard.removeSet")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tiers.map((tier, index) => {
            const from = index ? tiers[index - 1]?.upTo : 0;
            const last = index === tiers.length - 1;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: a tier is its place in the order
              <TableRow key={index}>
                <TableCell>
                  {typeof from === "number" && Number.isFinite(from)
                    ? bound(from)
                    : t("incentives.none")}
                </TableCell>
                <TableCell>
                  {last && !closed ? (
                    t("incentives.wizard.open")
                  ) : (
                    <NumberBox
                      label={`${t("incentives.wizard.tierTo")} ${index + 1}`}
                      hideLabel
                      value={tier.upTo}
                      onChange={(upTo) => update(index, { upTo })}
                    />
                  )}
                </TableCell>
                <TableCell>
                  <NumberBox
                    label={`${t("incentives.wizard.tierValue")} ${index + 1}`}
                    hideLabel
                    value={tier.value}
                    onChange={(value) => update(index, { value })}
                  />
                </TableCell>
                <TableCell>
                  {tiers.length > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("incentives.wizard.removeTier", { number: index + 1 })}
                      onPress={() =>
                        onChange(
                          closeTiers(
                            tiers.filter((_, at) => at !== index),
                            closed,
                          ),
                        )
                      }
                    >
                      <Icons.close className="size-4" aria-hidden />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <p className="text-sm text-text-muted">
        {t(closed ? "incentives.wizard.tierHelpClosed" : "incentives.wizard.tierHelp")}
      </p>
      {tiers.length < INCENTIVE_LIMITS.tiers && (
        <Button
          variant="secondary"
          onPress={() => onChange([...tiers, { upTo: null, value: null }])}
        >
          {t("incentives.wizard.addTier")}
        </Button>
      )}
    </div>
  );
}

/** Only prorated amounts end with a bound; every other last tier is open. */
const closeTiers = (tiers: Structure["tiers"], closed: boolean): Structure["tiers"] =>
  tiers.map((tier, index) =>
    index === tiers.length - 1 && !closed ? { ...tier, upTo: null } : tier,
  );

function StructureFields({
  plan,
  structure,
  currency,
  onChange,
}: {
  plan: PlanInput;
  structure: Structure;
  currency: string;
  onChange: (structure: Structure) => void;
}) {
  const { t } = useIncentiveText(currency);
  const quantity = plan.type === "quota" && plan.quota?.measure === "quantity";
  const change = (changes: Partial<Structure>) => {
    const next = { ...structure, ...changes };
    const tiers = next.tiers.length ? next.tiers : [{ upTo: null, value: null }];
    onChange({
      ...next,
      tiers:
        next.kind === "fixed"
          ? []
          : closeTiers(tiers, next.kind === "tier_prorated" && next.value === "amount"),
    });
  };
  return (
    <div className="space-y-4">
      <RadioGroup
        label={t("incentives.wizard.kind")}
        value={structure.kind}
        onChange={(kind) => change({ kind: kind as Structure["kind"] })}
        options={STRUCTURE_KINDS.map((value) => ({
          value,
          label: t(`incentives.wizard.kinds.${value}`),
        }))}
      />
      <p className="text-sm text-text-muted">{t(`incentives.wizard.kindHelp.${structure.kind}`)}</p>
      <RadioGroup
        label={t("incentives.wizard.value")}
        value={structure.value}
        onChange={(value) => change({ value: value as Structure["value"] })}
        options={[
          { value: "percent", label: t("incentives.wizard.percent"), isDisabled: quantity },
          { value: "amount", label: t("incentives.wizard.amount") },
        ]}
      />
      {structure.kind === "fixed" ? (
        <NumberBox
          label={
            structure.value === "percent"
              ? t("incentives.wizard.rate")
              : t(
                  plan.basis === "items" && plan.type === "transaction"
                    ? "incentives.wizard.perPiece"
                    : "incentives.wizard.fixedAmount",
                  { currency },
                )
          }
          value={structure.amount}
          onChange={(amount) => change({ amount })}
        />
      ) : (
        <TierRows
          structure={structure}
          quota={plan.type === "quota"}
          currency={currency}
          onChange={(tiers) => onChange({ ...structure, tiers })}
        />
      )}
      <Example structure={structure} plan={plan} currency={currency} />
    </div>
  );
}

export function StructureEditor({
  plan,
  products,
  currency,
  onChange,
}: {
  plan: PlanInput;
  products: readonly { id: string; name: string }[];
  currency: string;
  onChange: (sets: PlanSet[]) => void;
}) {
  const { t } = useIncentiveText(currency);
  const { sets } = plan;
  const update = (index: number, changes: Partial<PlanSet>) =>
    onChange(sets.map((set, at) => (at === index ? { ...set, ...changes } : set)));
  if (plan.basis === "total")
    return (
      <StructureFields
        plan={plan}
        structure={sets[0]?.structure ?? EMPTY_STRUCTURE}
        currency={currency}
        onChange={(structure) => update(0, { structure })}
      />
    );
  return (
    <div className="space-y-6">
      {sets.map((set, index) => {
        const chosen = set.products ?? [];
        const known = new Set(products.map(({ id }) => id));
        return (
          <section
            // biome-ignore lint/suspicious/noArrayIndexKey: a set has no other identity
            key={index}
            aria-label={t("incentives.wizard.set", { number: index + 1 })}
            className="space-y-4 rounded-md border border-border p-4"
          >
            <Heading title={t("incentives.wizard.set", { number: index + 1 })}>
              {sets.length > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={() => onChange(sets.filter((_, at) => at !== index))}
                >
                  {t("incentives.wizard.removeSet")}
                </Button>
              )}
            </Heading>
            <TextField
              label={t("incentives.wizard.setName")}
              maxLength={100}
              value={set.name}
              onChange={(name) => update(index, { name })}
            />
            <div className="flex flex-wrap items-end gap-4">
              <Choice
                label={t("incentives.wizard.products")}
                value={set.products ? "named" : "rest"}
                options={[
                  { id: "named", label: t("incentives.wizard.productsNamed") },
                  { id: "rest", label: t("incentives.wizard.productsRest") },
                ]}
                onChange={(kind) => update(index, { products: kind === "named" ? [] : null })}
              />
              {set.products && (
                <MultiSelect
                  label={t("incentives.wizard.productsNamed")}
                  placeholder={t("incentives.wizard.chooseProducts")}
                  options={[...chosen.filter(({ id }) => !known.has(id)), ...products].map(
                    ({ id, name }) => ({ id, label: name }),
                  )}
                  value={chosen.map(({ id }) => id)}
                  onChange={(ids) => {
                    const names = new Map(
                      [...chosen, ...products].map((one) => [one.id, one.name]),
                    );
                    update(index, {
                      products: ids.map((id) => ({ id, name: names.get(id) ?? "" })),
                    });
                  }}
                />
              )}
            </div>
            <StructureFields
              plan={plan}
              structure={set.structure}
              currency={currency}
              onChange={(structure) => update(index, { structure })}
            />
          </section>
        );
      })}
      {plan.type === "transaction" && sets.length < INCENTIVE_LIMITS.sets && (
        <Button
          variant="secondary"
          onPress={() =>
            onChange([...sets, { name: "", products: [], structure: EMPTY_STRUCTURE }])
          }
        >
          {t("incentives.wizard.addSet")}
        </Button>
      )}
    </div>
  );
}

export const EMPTY_STRUCTURE: Structure = {
  kind: "fixed",
  value: "percent",
  amount: null,
  tiers: [],
};
