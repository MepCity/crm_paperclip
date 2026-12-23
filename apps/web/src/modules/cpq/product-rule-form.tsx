"use client";

import {
  CPQ_LIMITS,
  DUPLICATE_ACTIONS,
  type DuplicateAction,
  PRODUCT_EVENTS,
  type ProductRule,
} from "@crm/core/records/cpq";
import { useState } from "react";
import { DecimalInput } from "@/components/ui/decimal-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { ChooseProducts, DocumentCriteria, Radio, Step } from "./parts";
import {
  type CompanionDraft,
  draftOfProductRule,
  inputOfProductRule,
  isProductRuleComplete,
  newCompanion,
  type ProductRuleDraft,
  QUANTITY_KINDS,
} from "./product-draft";
import {
  ProductsStep,
  RemoveProduct,
  type RuleFormProps,
  RuleFrame,
  useProductNames,
} from "./rule-frame";

/** How a product comes with those of the rule. */
function CompanionEditor({
  name,
  value,
  fixed,
  required,
  onChange,
  onRemove,
}: {
  name: string;
  value: CompanionDraft;
  /** Without a named product there is no quantity to calculate with. */
  fixed: boolean;
  required: boolean;
  onChange: (value: CompanionDraft) => void;
  onRemove: () => void;
}) {
  const t = useUiTranslations();
  const { kind, number, description, free, duplicates } = value;
  const set = (patch: Partial<CompanionDraft>) => onChange({ ...value, ...patch });
  return (
    <fieldset className="space-y-3 rounded-md bg-surface-subtle p-3">
      <legend className="sr-only">{name}</legend>
      <div className="flex items-center justify-between gap-3">
        <span className="text-md text-text">{name}</span>
        <RemoveProduct name={name} onPress={onRemove} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Choice
          hideLabel
          label={t("cpq.product.quantityKind", { name })}
          value={kind}
          options={QUANTITY_KINDS.filter((id) => !fixed || id === "absolute").map((id) => ({
            id,
            label: t(`cpq.product.kinds.${id}`),
          }))}
          onChange={(next) => set({ kind: next })}
        />
        <DecimalInput
          required
          aria-label={t("cpq.product.number", { name })}
          label={t("cpq.product.number", { name })}
          className={`${controlClass} w-32`}
          minValue={0}
          maximumFractionDigits={9}
          value={number}
          onChange={(next) => set({ number: next })}
        />
        <input
          aria-label={t("cpq.product.descriptionOf", { name })}
          placeholder={t("cpq.product.descriptionHint")}
          className={`${controlClass} min-w-72 grow`}
          maxLength={CPQ_LIMITS.description}
          value={description}
          onChange={(event) => set({ description: event.target.value })}
        />
      </div>
      <div className="flex flex-wrap items-center gap-6">
        <label className="flex items-center gap-2 text-md text-text">
          <input
            type="checkbox"
            aria-label={t("cpq.product.freeOf", { name })}
            checked={free}
            onChange={(event) => set({ free: event.target.checked })}
          />
          {t("cpq.product.free")}
        </label>
        {required && (
          <div className="flex items-center gap-2 text-md text-text">
            <span aria-hidden>{t("cpq.product.duplicates")}</span>
            <Choice<DuplicateAction | "none">
              hideLabel
              label={t("cpq.product.duplicatesOf", { name })}
              value={duplicates ?? "none"}
              options={(["none", ...DUPLICATE_ACTIONS] as const).map((id) => ({
                id,
                label: t(`cpq.product.duplicateActions.${id}`),
              }))}
              onChange={(next) => set({ duplicates: next === "none" ? null : next })}
            />
          </div>
        )}
      </div>
    </fieldset>
  );
}

export function ProductRuleForm({
  orgSlug,
  rule,
  start,
  documentFields,
  productFields,
  productNames,
  users,
  readOnly,
}: RuleFormProps<ProductRule, ProductRuleDraft>) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState<ProductRuleDraft>(() =>
    rule ? draftOfProductRule(rule) : (start as ProductRuleDraft),
  );
  const names = useProductNames(productNames);
  const { module, on, products, excluded } = draft;
  const set = (patch: Partial<ProductRuleDraft>) => setDraft((now) => ({ ...now, ...patch }));
  const any = products[0]?.productId === null;
  const place = (path: string): string | undefined => {
    const [part = "", at] = path.split(".");
    const index = Number(at);
    if (part === "products") return names.nameOf(products[index]?.productId ?? null);
    if (part === "required" || part === "suggested") {
      const id = draft[part][index]?.productId;
      return id ? names.nameOf(id) : t(`cpq.product.${part}`);
    }
    if (part === "excluded") {
      const id = excluded[index];
      return id ? names.nameOf(id) : t("cpq.product.excluded");
    }
    if (part === "update" || part === "limits" || part === "actions")
      return t(`cpq.product.${part}`);
    return undefined;
  };
  const number = (key: "quantity" | "min" | "max") => (
    <Labeled label={t(`cpq.product.${key}`)}>
      <DecimalInput
        label={t(`cpq.product.${key}`)}
        className={`${controlClass} w-32`}
        minValue={0}
        maximumFractionDigits={9}
        value={draft[key]}
        onChange={(next) => set({ [key]: next })}
      />
    </Labeled>
  );
  return (
    <RuleFrame
      orgSlug={orgSlug}
      kind="product"
      rule={rule}
      draft={draft}
      onChange={set}
      input={() => inputOfProductRule(draft)}
      complete={isProductRuleComplete(draft)}
      readOnly={readOnly}
      place={place}
    >
      {(locked) => (
        <>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm text-text-muted">{t("cpq.product.on")}</legend>
            <div className="flex flex-wrap gap-6">
              {PRODUCT_EVENTS.map((id) => (
                <Radio
                  key={id}
                  name="execution-time"
                  label={t(`cpq.product.events.${id}`)}
                  checked={on === id}
                  onChange={() => set({ on: id })}
                />
              ))}
            </div>
          </fieldset>
          <ProductsStep
            products={products}
            names={names}
            fields={productFields}
            users={users}
            locked={locked}
            create={(productId) => ({ productId, condition: null })}
            onChange={(next) => {
              const fixed = (list: readonly CompanionDraft[]) =>
                next[0]?.productId === null
                  ? list.map((one) => ({ ...one, kind: "absolute" as const }))
                  : list;
              set({
                products: next,
                required: fixed(draft.required),
                suggested: fixed(draft.suggested),
              });
            }}
          />
          <DocumentCriteria
            module={module}
            fields={documentFields}
            users={users}
            value={draft.condition}
            onChange={(condition) => set({ condition })}
          />
          <Step title={t("cpq.product.actions")}>
            <p className="text-md text-text-muted">{t("cpq.product.actionsHint")}</p>
            {(["required", "suggested"] as const).map((part) => (
              <section key={part} aria-label={t(`cpq.product.${part}`)} className="space-y-3">
                <h4 className="font-semibold text-md text-text">{t(`cpq.product.${part}`)}</h4>
                <p className="text-sm text-text-muted">{t(`cpq.product.${part}Hint`)}</p>
                <ChooseProducts
                  label={t(
                    part === "required" ? "cpq.product.addRequired" : "cpq.product.addSuggested",
                  )}
                  value={draft[part].map(({ productId }) => productId)}
                  names={names.names}
                  most={CPQ_LIMITS.companions}
                  disabled={locked}
                  onChange={(ids, chosen) => {
                    names.add(chosen);
                    set({
                      [part]: ids.map(
                        (id) =>
                          draft[part].find(({ productId }) => productId === id) ?? newCompanion(id),
                      ),
                    });
                  }}
                />
                {draft[part].map((one, index) => (
                  <CompanionEditor
                    key={one.productId}
                    name={names.nameOf(one.productId)}
                    value={one}
                    fixed={any}
                    required={part === "required"}
                    onChange={(next) =>
                      set({ [part]: draft[part].map((old, at) => (at === index ? next : old)) })
                    }
                    onRemove={() => set({ [part]: draft[part].filter((_, at) => at !== index) })}
                  />
                ))}
              </section>
            ))}
            <section aria-label={t("cpq.product.excluded")} className="space-y-3">
              <h4 className="font-semibold text-md text-text">{t("cpq.product.excluded")}</h4>
              <p className="text-sm text-text-muted">{t("cpq.product.excludedHint")}</p>
              <ChooseProducts
                label={t("cpq.product.addExcluded")}
                value={excluded}
                names={names.names}
                most={CPQ_LIMITS.companions}
                disabled={locked}
                onChange={(ids, chosen) => {
                  names.add(chosen);
                  set({ excluded: ids });
                }}
              />
              {excluded.map((id) => (
                <div
                  key={id}
                  className="flex items-center justify-between gap-3 rounded-md bg-surface-subtle p-3 text-md text-text"
                >
                  {names.nameOf(id)}
                  <RemoveProduct
                    name={names.nameOf(id)}
                    onPress={() => set({ excluded: excluded.filter((one) => one !== id) })}
                  />
                </div>
              ))}
            </section>
            <section aria-label={t("cpq.product.update")} className="space-y-3">
              <h4 className="font-semibold text-md text-text">{t("cpq.product.update")}</h4>
              <p className="text-sm text-text-muted">{t("cpq.product.updateHint")}</p>
              <div className="flex flex-wrap items-end gap-4">
                {number("quantity")}
                <div className="min-w-72 grow">
                  <Labeled label={t("cpq.description")}>
                    <input
                      className={controlClass}
                      maxLength={CPQ_LIMITS.description}
                      value={draft.text}
                      onChange={(event) => set({ text: event.target.value })}
                    />
                  </Labeled>
                </div>
              </div>
            </section>
            <section aria-label={t("cpq.product.limits")} className="space-y-3">
              <h4 className="font-semibold text-md text-text">{t("cpq.product.limits")}</h4>
              <p className="text-sm text-text-muted">{t("cpq.product.limitsHint")}</p>
              <div className="flex flex-wrap gap-4">
                {number("min")}
                {number("max")}
              </div>
            </section>
          </Step>
        </>
      )}
    </RuleFrame>
  );
}
