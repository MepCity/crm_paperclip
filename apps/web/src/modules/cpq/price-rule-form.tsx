"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  CPQ_LIMITS,
  PRICE_BASES,
  PRICE_METHODS,
  type PriceField,
  type PriceRule,
  type PriceRuleType,
} from "@crm/core/records/cpq";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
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
import { useFormat } from "@/lib/format-context";
import { currencySymbol } from "@/lib/records/record-format";
import { controlClass, Labeled, WholeNumber } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { Problems } from "@/modules/scoring-rules/problems";
import { type CpqResult, saveCpqRule } from "./actions";
import { cpqPath } from "./kinds";
import { linesLabel, useLineFields } from "./names";
import {
  ChooseProducts,
  DocumentCriteria,
  OptionalCriteria,
  type ProductNames,
  Radio,
  Step,
} from "./parts";
import {
  draftOfPriceRule,
  inputOfPriceRule,
  isComplete,
  newProduct,
  newRange,
  type PriceDraft,
  type PriceRuleDraft,
  type ProductDraft,
  shownRangeProblems,
} from "./price-draft";

const RANGE_TEXT = {
  whole: "serverErrors.messages.cpqRangeWhole",
  order: "serverErrors.messages.cpqRangeOrder",
  overlap: "serverErrors.messages.cpqRangeOverlap",
} as const;

/** How much one product costs, or how much is taken off it. */
function PriceEditor({
  name,
  type,
  field,
  value,
  onChange,
}: {
  name: string;
  type: PriceRuleType;
  field: PriceField;
  value: PriceDraft;
  onChange: (value: PriceDraft) => void;
}) {
  const t = useUiTranslations();
  const symbol = currencySymbol(useFormat());
  const { base, method, ranges } = value;
  const unit = base === "rate" ? "%" : base ? symbol : "";
  const valueLabel = `${t(`cpq.price.value.${field}`)}${unit ? ` (${unit})` : ""}`;
  const setRange = (index: number, patch: Partial<(typeof ranges)[number]>) =>
    onChange({
      ...value,
      ranges: ranges.map((range, at) => (at === index ? { ...range, ...patch } : range)),
    });
  const problems = type === "volume" ? shownRangeProblems(ranges) : new Map();
  const open = Boolean(base && method);
  return (
    <fieldset className="space-y-4 rounded-md border border-border p-4">
      <legend className="px-1 font-semibold text-md text-text">{name}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm text-text-muted">{`${t("cpq.price.base")} *`}</legend>
          {PRICE_BASES.map((id) => (
            <Radio
              key={id}
              name={`base-${name}`}
              label={t(`cpq.price.bases.${id}`)}
              hint={t(`cpq.price.baseHints.${field}.${id}`)}
              checked={base === id}
              onChange={() => onChange({ ...value, base: id })}
            />
          ))}
        </fieldset>
        {type === "volume" && (
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm text-text-muted">{`${t("cpq.price.method")} *`}</legend>
            {PRICE_METHODS.map((id) => (
              <Radio
                key={id}
                name={`method-${name}`}
                label={t(`cpq.price.methods.${id}`)}
                hint={t(`cpq.price.methodHints.${id}`)}
                checked={method === id}
                onChange={() => onChange({ ...value, method: id })}
              />
            ))}
          </fieldset>
        )}
      </div>
      {type === "direct" ? (
        <Labeled label={`${valueLabel} *`}>
          <DecimalInput
            required
            disabled={!base}
            className={`${controlClass} w-40`}
            label={valueLabel}
            minValue={0}
            maximumFractionDigits={9}
            value={value.value}
            onChange={(next) => onChange({ ...value, value: next })}
          />
        </Labeled>
      ) : (
        <>
          <p className="text-sm text-text-muted">{t("cpq.price.ranges")}</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{`${t("cpq.price.quantity")} – ${t("cpq.price.from")}`}</TableHead>
                <TableHead>{`${t("cpq.price.quantity")} – ${t("cpq.price.to")}`}</TableHead>
                <TableHead>{valueLabel}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("cpq.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ranges.map((range, index) => {
                const cell = (label: string) =>
                  `${name}: ${t("cpq.price.rangeCell", { field: label, n: index + 1 })}`;
                const problem = (end: "from" | "to") => {
                  const found = problems.get(`${index}.${end}`) as
                    | keyof typeof RANGE_TEXT
                    | undefined;
                  return found ? (
                    <span role="alert" className="block text-danger text-xs">
                      {t(RANGE_TEXT[found])}
                    </span>
                  ) : null;
                };
                return (
                  <TableRow key={range.key}>
                    {(["from", "to"] as const).map((end) => (
                      <TableCell key={end}>
                        <fieldset disabled={!open}>
                          <WholeNumber
                            hideLabel
                            min={1}
                            label={cell(t(`cpq.price.${end}`))}
                            value={range[end]}
                            onChange={(next) => setRange(index, { [end]: next })}
                          />
                        </fieldset>
                        {problem(end)}
                      </TableCell>
                    ))}
                    <TableCell>
                      <DecimalInput
                        disabled={!open}
                        className={`${controlClass} w-32`}
                        label={cell(valueLabel)}
                        aria-label={cell(valueLabel)}
                        minValue={0}
                        maximumFractionDigits={9}
                        value={range.value}
                        onChange={(next) => setRange(index, { value: next })}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        isDisabled={!open || ranges.length === 1}
                        aria-label={t("cpq.price.removeRange", { n: index + 1 })}
                        onPress={() =>
                          onChange({ ...value, ranges: ranges.filter((_, at) => at !== index) })
                        }
                      >
                        <Icons.close aria-hidden className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Button
            variant="ghost"
            isDisabled={!open || ranges.length >= CPQ_LIMITS.ranges}
            onPress={() => {
              const last = ranges.at(-1)?.to;
              onChange({ ...value, ranges: [...ranges, newRange(last ? last + 1 : null)] });
            }}
          >
            {`+ ${t("cpq.price.addRange")}`}
          </Button>
        </>
      )}
    </fieldset>
  );
}

export function PriceRuleForm({
  orgSlug,
  rule,
  start,
  documentFields,
  productFields,
  productNames,
  users,
  readOnly,
}: {
  orgSlug: string;
  rule?: PriceRule;
  /** What the popup asked, for a new rule. */
  start?: PriceRuleDraft;
  documentFields: readonly FieldDefinition[];
  productFields: readonly FieldDefinition[];
  productNames: ProductNames;
  users: readonly Named[];
  readOnly: boolean;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [draft, setDraft] = useState<PriceRuleDraft>(() =>
    rule ? draftOfPriceRule(rule) : (start as PriceRuleDraft),
  );
  const [names, setNames] = useState(productNames);
  const [result, setResult] = useState<CpqResult | null>(null);
  const [calling, setCalling] = useState(false);
  const [refreshing, refresh] = useTransition();
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const lineFields = useLineFields(productFields);
  const list = cpqPath(orgSlug, "price");
  const { module, type, field, products } = draft;
  const set = (patch: Partial<PriceRuleDraft>) => setDraft((now) => ({ ...now, ...patch }));
  const any = products[0]?.productId === null;
  const nameOf = (id: string | null) =>
    id === null ? t("cpq.anyProduct") : (names[id] ?? t("cpq.productGone"));
  const setProduct = (index: number, patch: Partial<ProductDraft>) =>
    set({ products: products.map((one, at) => (at === index ? { ...one, ...patch } : one)) });
  const busy = calling || refreshing;
  const complete = isComplete(draft);

  async function save() {
    setCalling(true);
    setResult(null);
    const outcome = await saveCpqRule(
      orgSlug,
      "price",
      inputOfPriceRule(draft),
      rule && { id: rule.id, revision: rule.revision },
    ).catch((): CpqResult => ({ status: "error", message: t("cpq.error") }));
    setCalling(false);
    setResult(outcome);
    if (outcome.status !== "success") return;
    keep(draft);
    if (rule) refresh(() => router.refresh());
    else void unsaved.settle().then(() => router.push(list));
  }
  const title = t(rule ? "cpq.price.edit" : "cpq.price.create");
  const facts = [
    [t("cpq.price.type"), t(`cpq.price.types.${type}`)],
    [t("cpq.price.field"), t(`cpq.price.fields.${field}`)],
    ...(type === "volume" ? [[t("cpq.price.unit"), t("cpq.price.quantity")]] : []),
    [t("cpq.module"), display.getModulePlural(module)],
    [t("cpq.layout"), t("cpq.standardLayout")],
    [t("cpq.subform"), linesLabel(display, module)],
  ];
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
      <Problems
        state={result}
        place={(path) => {
          const index = /^products\.(\d+)/.exec(path)?.[1];
          return index === undefined
            ? undefined
            : nameOf(products[Number(index)]?.productId ?? null);
        }}
      />
      {result?.status === "success" && rule && !changed && (
        <p role="status" className="text-sm text-text">
          {t("cpq.saved")}
        </p>
      )}
      {readOnly && <p className="text-md text-text-muted">{t("cpq.readOnly")}</p>}
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-md">
        {facts.map(([label, text]) => (
          <div key={label}>
            <dt className="text-sm text-text-muted">{label}</dt>
            <dd className="text-text">{text}</dd>
          </div>
        ))}
      </dl>
      {/* `disabled` reaches every control of the rule for whoever may only read it. */}
      <fieldset disabled={readOnly || busy} className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labeled label={`${t("cpq.name")} *`}>
            <input
              className={controlClass}
              maxLength={CPQ_LIMITS.name}
              value={draft.name}
              onChange={(event) => set({ name: event.target.value })}
            />
          </Labeled>
          <Labeled label={t("cpq.description")}>
            <textarea
              rows={2}
              className={controlClass}
              maxLength={CPQ_LIMITS.description}
              value={draft.description}
              onChange={(event) => set({ description: event.target.value })}
            />
          </Labeled>
        </div>
        <Switch
          label={t("cpq.active")}
          isSelected={draft.active}
          isDisabled={readOnly || busy}
          onChange={(active) => set({ active })}
        />
        <Step title={t("cpq.products")}>
          <div className="flex flex-wrap gap-6">
            <Radio
              name="which-products"
              label={t("cpq.specificProducts")}
              checked={!any}
              onChange={() => set({ products: [] })}
            />
            <Radio
              name="which-products"
              label={t("cpq.anyProduct")}
              checked={any}
              disabled={type === "volume"}
              onChange={() => set({ products: [newProduct(null)] })}
            />
          </div>
          {!any && (
            <ChooseProducts
              label={t("cpq.chooseProducts")}
              value={products.flatMap(({ productId }) => productId ?? [])}
              names={names}
              most={CPQ_LIMITS.products}
              disabled={readOnly || busy}
              onChange={(ids, chosen) => {
                setNames({ ...names, ...chosen });
                set({
                  products: ids.map(
                    (id) => products.find(({ productId }) => productId === id) ?? newProduct(id),
                  ),
                });
              }}
            />
          )}
          {products.map(({ productId, condition }, index) => {
            const name = nameOf(productId);
            return (
              <div key={productId ?? "any"} className="space-y-2 rounded-md bg-surface-subtle p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-md text-text">{name}</span>
                  {productId !== null && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("cpq.removeProduct", { name })}
                      onPress={() => set({ products: products.filter((_, at) => at !== index) })}
                    >
                      <Icons.close aria-hidden className="h-4 w-4" />
                    </Button>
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
                  onChange={(next) => setProduct(index, { condition: next })}
                />
              </div>
            );
          })}
        </Step>
        <DocumentCriteria
          module={module}
          fields={documentFields}
          users={users}
          value={draft.condition}
          onChange={(condition) => set({ condition })}
        />
        <Step title={t(`cpq.price.set.${field}`)}>
          <p className="text-md text-text-muted">{t(`cpq.price.setHint.${field}`)}</p>
          {products.map((product, index) => (
            <PriceEditor
              key={product.productId ?? "any"}
              name={nameOf(product.productId)}
              type={type}
              field={field}
              value={product.price}
              onChange={(price) => setProduct(index, { price })}
            />
          ))}
        </Step>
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
