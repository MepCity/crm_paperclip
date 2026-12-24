"use client";

import { formatCurrency, formatNumber } from "@crm/core/format";
import type { RequirementModule } from "@crm/core/partners";
import {
  type Benefit,
  CYCLES,
  PARTNER_LIMITS,
  type Program,
  type ProgramInput,
  type Requirement,
  type Tier,
} from "@crm/core/partners/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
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
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";
import { saveProgram } from "./actions";
import { RequirementDialog } from "./requirement-dialog";
import { Problem } from "./shared";

export interface ProgramForm {
  modules: readonly RequirementModule[];
  people: readonly { id: string; name: string }[];
}

const newTier = (name = ""): Tier => ({
  id: crypto.randomUUID(),
  name,
  match: "all",
  requirements: [],
});

/** "at least 5", "1 to 3", with money in the currency of the organization. */
export function useTargetText(modules: ProgramForm["modules"], currency: string) {
  const t = useUiTranslations();
  const format = useFormat();
  const number = (one: Requirement, value: number) =>
    modules
      .find((m) => m.module === one.module)
      ?.fields.find((field) => field.apiName === one.field)?.dataType === "currency"
      ? formatCurrency(value, currency, format)
      : formatNumber(value, { ...format, maximumFractionDigits: 2 });
  const target = (one: Requirement) =>
    one.min !== null && one.max !== null
      ? t("partners.program.requirement.between", {
          min: number(one, one.min),
          max: number(one, one.max),
        })
      : one.min !== null
        ? t("partners.program.requirement.atLeast", { value: number(one, one.min) })
        : t("partners.program.requirement.atMost", { value: number(one, one.max ?? 0) });
  return { number, target };
}

/** Everything a program asks for and gives, saved in one go. */
export function ProgramEditor({
  orgSlug,
  program,
  form,
  currency,
  broken = [],
}: {
  orgSlug: string;
  program: Program | null;
  form: ProgramForm;
  currency: string;
  broken?: readonly string[];
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const language = useUiLanguage();
  const router = useRouter();
  const { target } = useTargetText(form.modules, currency);
  const [draft, setDraft] = useState<ProgramInput>(() =>
    program
      ? {
          name: program.name,
          description: program.description,
          kind: program.kind,
          cycle: program.cycle,
          startMonth: program.startMonth,
          stayCycles: program.stayCycles,
          tiers: program.tiers,
          benefits: program.benefits,
        }
      : {
          name: "",
          description: "",
          kind: "tiered",
          cycle: "quarter",
          startMonth: 1,
          stayCycles: 1,
          tiers: [newTier()],
          benefits: [],
        },
  );
  const [asking, setAsking] = useState<{ tier: string; requirement: Requirement | null } | null>(
    null,
  );
  const [benefit, setBenefit] = useState<Benefit | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result<string> | null>(null);
  const update = (changes: Partial<ProgramInput>) => {
    setDraft({ ...draft, ...changes });
    setResult(null);
  };
  const changeTier = (id: string, changes: Partial<Tier>) =>
    update({ tiers: draft.tiers.map((tier) => (tier.id === id ? { ...tier, ...changes } : tier)) });
  const tierName = (tier: Tier, index: number) =>
    draft.kind === "flat"
      ? t("partners.program.benefit.value")
      : tier.name || t("partners.program.tier.one", { count: index + 1 });
  const months = Array.from({ length: 12 }, (_, index) => ({
    id: String(index + 1),
    label: new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" }).format(
      Date.UTC(2026, index, 1),
    ),
  }));
  const place = (path: string) => {
    const [part, first, second, third] = path.split(".");
    if (part === "name") return t("partners.program.name");
    const tier = draft.tiers[Number(first)];
    if (part === "tiers" && tier) {
      const name = tierName(tier, Number(first));
      const asked = second === "requirements" ? tier.requirements[Number(third)] : undefined;
      return asked ? `${name}, ${asked.name}` : name;
    }
    if (part === "tiers") return t("partners.program.tiers");
    return part === "benefits" ? t("partners.program.benefit.title") : undefined;
  };
  const save = async () => {
    setPending(true);
    const answer = await saveProgram(orgSlug, program?.id ?? null, draft).catch(() => NO_ANSWER);
    setPending(false);
    setResult(answer);
    if (!answer.ok) return;
    if (program) router.refresh();
    else router.push(`/crm/${orgSlug}/settings/partner-programs/${answer.value}`);
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div className="space-y-4">
        <TextField
          label={t("partners.program.name")}
          isRequired
          maxLength={100}
          value={draft.name}
          onChange={(name) => update({ name })}
        />
        <TextField
          label={t("partners.program.description")}
          maxLength={PARTNER_LIMITS.text}
          value={draft.description}
          onChange={(description) => update({ description })}
        />
        <RadioGroup
          label={t("partners.program.kind")}
          value={draft.kind}
          onChange={(kind) =>
            update(kind === "flat" ? { kind, tiers: draft.tiers.slice(0, 1) } : { kind: "tiered" })
          }
          options={(["tiered", "flat"] as const).map((value) => ({
            value,
            label: t(`partners.program.kinds.${value}`),
          }))}
        />
        <div className="flex flex-wrap gap-4">
          <Choice
            label={t("partners.program.cycle")}
            value={draft.cycle}
            options={CYCLES.map((id) => ({ id, label: t(`partners.program.cycles.${id}`) }))}
            onChange={(cycle) => update({ cycle })}
          />
          {draft.cycle !== "month" && (
            <Choice
              label={t("partners.program.startMonth")}
              value={String(draft.startMonth)}
              options={months}
              onChange={(month) => update({ startMonth: Number(month) })}
            />
          )}
          {draft.kind === "tiered" && (
            <Choice
              label={t("partners.program.stayCycles")}
              value={String(draft.stayCycles)}
              options={["1", "2", "3", "4"].map((id) => ({ id, label: id }))}
              onChange={(count) => update({ stayCycles: Number(count) })}
            />
          )}
        </div>
      </div>

      {draft.kind === "tiered" && (
        <p className="text-sm text-text-muted">{t("partners.program.tier.lowest")}</p>
      )}
      {draft.tiers.map((tier, index) => (
        <section
          key={tier.id}
          aria-label={tierName(tier, index)}
          className="space-y-3 rounded-md border border-border p-4"
        >
          {draft.kind === "tiered" && (
            <div className="flex items-end justify-between gap-4">
              <TextField
                label={t("partners.program.tier.name")}
                isRequired
                maxLength={100}
                value={tier.name}
                onChange={(name) => changeTier(tier.id, { name })}
              />
              {draft.tiers.length > 1 && (
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={t("partners.program.tier.remove", { name: tierName(tier, index) })}
                  onPress={() =>
                    update({
                      tiers: draft.tiers.filter((one) => one.id !== tier.id),
                      benefits: draft.benefits.map((one) => ({
                        ...one,
                        values: Object.fromEntries(
                          Object.entries(one.values).filter(([id]) => id !== tier.id),
                        ),
                      })),
                    })
                  }
                >
                  {t("partners.program.delete")}
                </Button>
              )}
            </div>
          )}
          <h3 className="font-semibold text-text">{t("partners.program.requirement.title")}</h3>
          {!tier.requirements.length && (
            <p className="text-sm text-text-muted">{t("partners.program.requirement.none")}</p>
          )}
          <ul className="space-y-2">
            {tier.requirements.map((one) => (
              <li key={one.id} className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-text">{one.name}</p>
                  <p className="text-sm text-text-muted">
                    {display.getModulePlural(one.module)}:{" "}
                    {t(`partners.program.requirement.counts.${one.count}`)}, {target(one)}
                  </p>
                  {broken.includes(one.id) && (
                    <p className="text-sm text-danger">
                      {t("partners.program.requirement.broken")}
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="compact"
                    aria-label={`${t("partners.program.edit")}: ${one.name}`}
                    onPress={() => setAsking({ tier: tier.id, requirement: one })}
                  >
                    {t("partners.program.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="compact"
                    aria-label={t("partners.program.requirement.remove", { name: one.name })}
                    onPress={() =>
                      changeTier(tier.id, {
                        requirements: tier.requirements.filter((other) => other.id !== one.id),
                      })
                    }
                  >
                    {t("partners.program.delete")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {tier.requirements.length > 1 && (
            <div className="w-fit">
              <Choice
                label={t("partners.program.tier.match")}
                value={tier.match}
                options={(["all", "any"] as const).map((id) => ({
                  id,
                  label: t(`partners.program.tier.${id}`),
                }))}
                onChange={(match) => changeTier(tier.id, { match })}
              />
            </div>
          )}
          <Button
            variant="secondary"
            size="compact"
            isDisabled={
              !form.modules.length || tier.requirements.length >= PARTNER_LIMITS.requirements
            }
            onPress={() => setAsking({ tier: tier.id, requirement: null })}
          >
            {t("partners.program.requirement.new")}
          </Button>
        </section>
      ))}
      {draft.kind === "tiered" && draft.tiers.length < PARTNER_LIMITS.tiers && (
        <Button variant="secondary" onPress={() => update({ tiers: [...draft.tiers, newTier()] })}>
          {t("partners.program.tier.add")}
        </Button>
      )}

      <section aria-label={t("partners.program.benefit.title")} className="space-y-3">
        <h3 className="font-semibold text-text">{t("partners.program.benefit.title")}</h3>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("partners.program.name")}</TableHead>
              {draft.tiers.map((tier, index) => (
                <TableHead key={tier.id}>{tierName(tier, index)}</TableHead>
              ))}
              <TableHead>
                <span className="sr-only">{t("partners.program.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody
            columnCount={draft.tiers.length + 2}
            emptyMessage={t("partners.program.benefit.none")}
          >
            {draft.benefits.map((one) => (
              <TableRow key={one.id}>
                <TableCell>
                  <p>{one.name}</p>
                  {one.description && <p className="text-sm text-text-muted">{one.description}</p>}
                </TableCell>
                {draft.tiers.map((tier) => {
                  const value = one.values[tier.id];
                  return (
                    <TableCell key={tier.id}>
                      {!value
                        ? "—"
                        : one.kind === "number"
                          ? formatNumber(Number(value), { ...format, maximumFractionDigits: 2 })
                          : value}
                    </TableCell>
                  );
                })}
                <TableCell>
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="ghost"
                      size="compact"
                      aria-label={`${t("partners.program.edit")}: ${one.name}`}
                      onPress={() => setBenefit(one)}
                    >
                      {t("partners.program.edit")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="compact"
                      aria-label={t("partners.program.benefit.remove", { name: one.name })}
                      onPress={() =>
                        update({ benefits: draft.benefits.filter((other) => other.id !== one.id) })
                      }
                    >
                      {t("partners.program.delete")}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Button
          variant="secondary"
          size="compact"
          isDisabled={draft.benefits.length >= PARTNER_LIMITS.benefits}
          onPress={() =>
            setBenefit({
              id: crypto.randomUUID(),
              name: "",
              description: "",
              kind: "text",
              values: {},
            })
          }
        >
          {t("partners.program.benefit.new")}
        </Button>
      </section>

      <Problem result={result} place={place} />
      <div className="flex items-center gap-4">
        <Button isPending={pending} onPress={() => void save()}>
          {t("partners.program.save")}
        </Button>
        {result?.ok && program && (
          <p role="status" className="text-sm text-text-muted">
            {t("partners.program.saved")}
          </p>
        )}
      </div>

      {asking && (
        <RequirementDialog
          requirement={asking.requirement}
          modules={form.modules}
          people={form.people}
          onClose={() => setAsking(null)}
          onDone={(next) => {
            const { tier: tierId, requirement } = asking;
            const own = draft.tiers.find((tier) => tier.id === tierId)?.requirements ?? [];
            changeTier(tierId, {
              requirements: requirement
                ? own.map((one) => (one.id === next.id ? next : one))
                : [...own, next],
            });
            setAsking(null);
          }}
        />
      )}
      {benefit && (
        <BenefitDialog
          benefit={benefit}
          tiers={draft.tiers.map((tier, index) => ({ id: tier.id, name: tierName(tier, index) }))}
          isNew={!draft.benefits.some((one) => one.id === benefit.id)}
          onClose={() => setBenefit(null)}
          onDone={(next) => {
            const known = draft.benefits.some((one) => one.id === next.id);
            update({
              benefits: known
                ? draft.benefits.map((one) => (one.id === next.id ? next : one))
                : [...draft.benefits, next],
            });
            setBenefit(null);
          }}
        />
      )}
    </div>
  );
}

function BenefitDialog({
  benefit,
  tiers,
  isNew,
  onClose,
  onDone,
}: {
  benefit: Benefit;
  tiers: readonly { id: string; name: string }[];
  isNew: boolean;
  onClose: () => void;
  onDone: (benefit: Benefit) => void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState(benefit);
  const update = (changes: Partial<Benefit>) => setDraft({ ...draft, ...changes });
  return (
    <DialogFrame
      title={t(isNew ? "partners.program.benefit.new" : "partners.program.benefit.edit")}
      onClose={onClose}
    >
      <TextField
        label={t("partners.program.name")}
        isRequired
        maxLength={100}
        value={draft.name}
        onChange={(name) => update({ name })}
      />
      <TextField
        label={t("partners.program.description")}
        maxLength={PARTNER_LIMITS.text}
        value={draft.description}
        onChange={(description) => update({ description })}
      />
      <RadioGroup
        label={t("partners.program.benefit.kind")}
        value={draft.kind}
        onChange={(kind) => update({ kind: kind as Benefit["kind"], values: {} })}
        options={(["text", "number"] as const).map((value) => ({
          value,
          label: t(`partners.program.benefit.kinds.${value}`),
        }))}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        {tiers.map((tier) => (
          <label key={tier.id} className="flex flex-col gap-1 text-sm text-text-muted">
            <span>{tier.name}</span>
            <input
              type={draft.kind === "number" ? "number" : "text"}
              step="any"
              maxLength={200}
              className={controlClass}
              value={draft.values[tier.id] ?? ""}
              onChange={(event) =>
                update({ values: { ...draft.values, [tier.id]: event.target.value } })
              }
            />
          </label>
        ))}
      </div>
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button
          isDisabled={!draft.name.trim()}
          onPress={() => onDone({ ...draft, name: draft.name.trim() })}
        >
          {t("common.actions.confirm")}
        </Button>
      </div>
    </DialogFrame>
  );
}
