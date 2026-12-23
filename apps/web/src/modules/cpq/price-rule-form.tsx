"use client";

import {
  CPQ_LIMITS,
  PRICE_BASES,
  PRICE_METHODS,
  type PriceField,
  type PriceRule,
  type PriceRuleType,
} from "@crm/core/records/cpq";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { currencySymbol } from "@/lib/records/record-format";
import { controlClass, Labeled, WholeNumber } from "@/modules/automation-rules/controls";
import { DocumentCriteria, Radio, Step } from "./parts";
import {
  draftOfPriceRule,
  inputOfPriceRule,
  isComplete,
  newProduct,
  newRange,
  type PriceDraft,
  type PriceRuleDraft,
  shownRangeProblems,
} from "./price-draft";
import { ProductsStep, type RuleFormProps, RuleFrame, useProductNames } from "./rule-frame";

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
}: RuleFormProps<PriceRule, PriceRuleDraft>) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState<PriceRuleDraft>(() =>
    rule ? draftOfPriceRule(rule) : (start as PriceRuleDraft),
  );
  const names = useProductNames(productNames);
  const { module, type, field, products } = draft;
  const set = (patch: Partial<PriceRuleDraft>) => setDraft((now) => ({ ...now, ...patch }));
  return (
    <RuleFrame
      orgSlug={orgSlug}
      kind="price"
      rule={rule}
      draft={draft}
      onChange={set}
      input={() => inputOfPriceRule(draft)}
      complete={isComplete(draft)}
      readOnly={readOnly}
      facts={[
        [t("cpq.price.type"), t(`cpq.price.types.${type}`)],
        [t("cpq.price.field"), t(`cpq.price.fields.${field}`)],
        ...(type === "volume" ? [[t("cpq.price.unit"), t("cpq.price.quantity")] as const] : []),
      ]}
      place={(path) => {
        const index = /^products\.(\d+)/.exec(path)?.[1];
        return index === undefined
          ? undefined
          : names.nameOf(products[Number(index)]?.productId ?? null);
      }}
    >
      {(locked) => (
        <>
          <ProductsStep
            products={products}
            names={names}
            fields={productFields}
            users={users}
            noAny={type === "volume"}
            locked={locked}
            create={newProduct}
            onChange={(next) => set({ products: next })}
          />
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
                name={names.nameOf(product.productId)}
                type={type}
                field={field}
                value={product.price}
                onChange={(price) =>
                  set({
                    products: products.map((one, at) => (at === index ? { ...one, price } : one)),
                  })
                }
              />
            ))}
          </Step>
        </>
      )}
    </RuleFrame>
  );
}
