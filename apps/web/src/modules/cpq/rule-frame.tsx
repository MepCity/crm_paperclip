"use client";

import type { FieldDefinition } from "@crm/core/records";
import { CPQ_LIMITS, type CpqKind, type CpqModule, type CpqRule } from "@crm/core/records/cpq";
import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { ConditionDraft } from "@/modules/automation-rules/draft";
import type { Named } from "@/modules/automation-rules/types";
import { Problems } from "@/modules/scoring-rules/problems";
import { type CpqResult, saveCpqRule } from "./actions";
import { cpqPath } from "./kinds";
import { linesLabel, useLineFields } from "./names";
import { ChooseProducts, OptionalCriteria, type ProductNames, Radio, Step } from "./parts";

/** What the page of a rule hands to its form, whatever the kind. */
export interface RuleFormProps<Rule, Draft> {
  orgSlug: string;
  rule?: Rule;
  /** What the popup asked, for a new rule. */
  start?: Draft;
  documentFields: readonly FieldDefinition[];
  productFields: readonly FieldDefinition[];
  productNames: ProductNames;
  users: readonly Named[];
  readOnly: boolean;
}
interface CommonDraft {
  name: string;
  description: string;
  active: boolean;
  module: CpqModule;
}

/** The names of the products a form shows, with those chosen since. */
export function useProductNames(known: ProductNames) {
  const t = useUiTranslations();
  const [names, setNames] = useState(known);
  return {
    names,
    add: (more: ProductNames) => setNames((now) => ({ ...now, ...more })),
    nameOf: (id: string | null) =>
      id === null ? t("cpq.anyProduct") : (names[id] ?? t("cpq.productGone")),
  };
}

/** Everything around the steps of a rule: its name, whether it is on, saving and leaving. */
export function RuleFrame<Draft extends CommonDraft>({
  orgSlug,
  kind,
  rule,
  draft,
  onChange,
  input,
  complete,
  readOnly,
  facts,
  place,
  children,
}: {
  orgSlug: string;
  kind: CpqKind;
  rule: CpqRule | undefined;
  draft: Draft;
  onChange: (patch: Partial<CommonDraft>) => void;
  input: () => unknown;
  complete: boolean;
  readOnly: boolean;
  /** Label and text of what cannot change any more. */
  facts?: readonly (readonly [string, string])[];
  /** The name of the part of the rule that a refusal is about. */
  place: (path: string) => string | undefined;
  children: (locked: boolean) => ReactNode;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [result, setResult] = useState<CpqResult | null>(null);
  const [calling, setCalling] = useState(false);
  const [refreshing, refresh] = useTransition();
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const list = cpqPath(orgSlug, kind);
  const busy = calling || refreshing;
  const locked = readOnly || busy;

  async function save() {
    setCalling(true);
    setResult(null);
    const outcome = await saveCpqRule(
      orgSlug,
      kind,
      input(),
      rule && { id: rule.id, revision: rule.revision },
    ).catch((): CpqResult => ({ status: "error", message: t("cpq.error") }));
    setCalling(false);
    setResult(outcome);
    if (outcome.status !== "success") return;
    keep(draft);
    if (rule) refresh(() => router.refresh());
    else void unsaved.settle().then(() => router.push(list));
  }
  const title = t(`cpq.${kind}.${rule ? "edit" : "create"}`);
  const { module } = draft;
  const shown = [
    ...(facts ?? []),
    [t("cpq.module"), display.getModulePlural(module)],
    [t("cpq.layout"), t("cpq.standardLayout")],
    [t("cpq.subform"), linesLabel(display, module)],
  ] as const;
  return (
    <section
      aria-label={title}
      className="min-h-screen space-y-6 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {unsaved.dialog}
      <Link href={list}>{t("cpq.back")}</Link>
      <div className="flex items-center gap-3">
        <h2 className="font-semibold text-text text-xl">{title}</h2>
        <Badge>{t(draft.active ? "cpq.active" : "cpq.inactive")}</Badge>
      </div>
      <Problems state={result} place={place} />
      {result?.status === "success" && rule && !changed && (
        <p role="status" className="text-sm text-text">
          {t("cpq.saved")}
        </p>
      )}
      {readOnly && <p className="text-md text-text-muted">{t("cpq.readOnly")}</p>}
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-md">
        {shown.map(([label, text]) => (
          <div key={label}>
            <dt className="text-sm text-text-muted">{label}</dt>
            <dd className="text-text">{text}</dd>
          </div>
        ))}
      </dl>
      {/* `disabled` reaches every control of the rule for whoever may only read it. */}
      <fieldset disabled={locked} className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labeled label={`${t("cpq.name")} *`}>
            <input
              className={controlClass}
              maxLength={CPQ_LIMITS.name}
              value={draft.name}
              onChange={(event) => onChange({ name: event.target.value })}
            />
          </Labeled>
          <Labeled label={t("cpq.description")}>
            <textarea
              rows={2}
              className={controlClass}
              maxLength={CPQ_LIMITS.description}
              value={draft.description}
              onChange={(event) => onChange({ description: event.target.value })}
            />
          </Labeled>
        </div>
        <Switch
          label={t("cpq.active")}
          isSelected={draft.active}
          isDisabled={locked}
          onChange={(active) => onChange({ active })}
        />
        {children(locked)}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onPress={() => leaveOpenForms(() => router.push(list))}>
          {t("cpq.close")}
        </Button>
        {!readOnly && (
          <Button isDisabled={busy || !complete} onPress={() => void save()}>
            {t("cpq.save")}
          </Button>
        )}
        {!readOnly && !complete && (
          <span className="text-sm text-text-muted">{t("cpq.incomplete")}</span>
        )}
      </div>
    </section>
  );
}

/** Takes one product out of a list. */
export function RemoveProduct({ name, onPress }: { name: string; onPress: () => void }) {
  const t = useUiTranslations();
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={t("cpq.removeProduct", { name })}
      onPress={onPress}
    >
      <Icons.close aria-hidden className="h-4 w-4" />
    </Button>
  );
}

/** Which products a rule is for, each with a condition of its own. */
export function ProductsStep<
  Product extends { productId: string | null; condition: ConditionDraft | null },
>({
  products,
  names,
  fields,
  users,
  noAny,
  locked,
  create,
  onChange,
}: {
  products: readonly Product[];
  names: ReturnType<typeof useProductNames>;
  fields: readonly FieldDefinition[];
  users: readonly Named[];
  /** The rule needs named products. */
  noAny?: boolean;
  locked: boolean;
  create: (productId: string | null) => Product;
  onChange: (products: readonly Product[]) => void;
}) {
  const t = useUiTranslations();
  const lineFields = useLineFields(fields);
  const any = products[0]?.productId === null;
  return (
    <Step title={t("cpq.products")}>
      <div className="flex flex-wrap gap-6">
        <Radio
          name="which-products"
          label={t("cpq.specificProducts")}
          checked={!any}
          onChange={() => onChange([])}
        />
        <Radio
          name="which-products"
          label={t("cpq.anyProduct")}
          checked={any}
          disabled={noAny ?? false}
          onChange={() => onChange([create(null)])}
        />
      </div>
      {!any && (
        <ChooseProducts
          label={t("cpq.chooseProducts")}
          value={products.flatMap(({ productId }) => productId ?? [])}
          names={names.names}
          most={CPQ_LIMITS.products}
          disabled={locked}
          onChange={(ids, chosen) => {
            names.add(chosen);
            onChange(
              ids.map((id) => products.find(({ productId }) => productId === id) ?? create(id)),
            );
          }}
        />
      )}
      {products.map(({ productId, condition }, index) => {
        const name = names.nameOf(productId);
        return (
          <div key={productId ?? "any"} className="space-y-2 rounded-md bg-surface-subtle p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-md text-text">{name}</span>
              {productId !== null && (
                <RemoveProduct
                  name={name}
                  onPress={() => onChange(products.filter((_, at) => at !== index))}
                />
              )}
            </div>
            <OptionalCriteria
              label={t("cpq.conditionOf", { name })}
              addLabel={t("cpq.condition")}
              removeLabel={t("cpq.removeCriteria")}
              module=""
              fields={lineFields}
              users={users}
              value={condition}
              onChange={(next) =>
                onChange(
                  products.map((one, at) => (at === index ? { ...one, condition: next } : one)),
                )
              }
            />
          </div>
        );
      })}
    </Step>
  );
}
