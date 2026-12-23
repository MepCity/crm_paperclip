"use client";

import {
  CPQ_LIMITS,
  CPQ_MODULES,
  type CpqKind,
  type CpqModule,
  PRICE_FIELDS,
  PRICE_RULE_TYPES,
  type PriceField,
  type PriceRuleType,
} from "@crm/core/records/cpq";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { cpqPath } from "./kinds";
import { layoutIdOf, linesLabel } from "./names";

function Choose<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | "";
  /** Empty while an earlier choice is missing. */
  options: readonly { id: T; label: string }[];
  onChange: (value: T | "") => void;
}) {
  const t = useUiTranslations();
  return (
    <Labeled label={`${label} *`}>
      <select
        className={controlClass}
        value={value}
        disabled={!options.length}
        onChange={(event) => onChange(event.target.value as T | "")}
      >
        <option value="">{t("cpq.none")}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </Labeled>
  );
}

/** What a rule is for. Nothing is stored before the rule is saved on its own page. */
export function CreateDialog({
  orgSlug,
  kind,
  onClose,
}: {
  orgSlug: string;
  kind: CpqKind;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [name, setName] = useState("");
  const [module, setModule] = useState<CpqModule | "">("");
  const [layout, setLayout] = useState("");
  const [subform, setSubform] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<PriceRuleType | "">("");
  const [field, setField] = useState<PriceField | "">("");
  const [volume, setVolume] = useState<"Quantity" | "">("");
  const price = kind === "price";
  const ready =
    Boolean(name.trim() && module && layout && subform) &&
    (!price || Boolean(type && field && (type === "direct" || volume)));
  function open() {
    const query = new URLSearchParams({
      name: name.trim(),
      module,
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(price ? { type, field } : {}),
    });
    router.push(`${cpqPath(orgSlug, kind)}/create?${query}`);
  }
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="create-cpq-title"
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      panelStyle={{ width: "min(640px, 95vw)" }}
    >
      <form
        className="space-y-4 p-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) open();
        }}
      >
        <h2 id="create-cpq-title" className="font-semibold text-text text-xl">
          {t(`cpq.${kind}.create`)}
        </h2>
        <Labeled label={`${t("cpq.name")} *`}>
          <input
            required
            className={controlClass}
            maxLength={CPQ_LIMITS.name}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <div className="grid gap-4 sm:grid-cols-2">
          <Choose
            label={t("cpq.module")}
            value={module}
            options={CPQ_MODULES.map((id) => ({ id, label: display.getModulePlural(id) }))}
            onChange={(next) => {
              setModule(next);
              setLayout("");
              setSubform("");
            }}
          />
          <Choose
            label={t("cpq.layout")}
            value={layout}
            options={module ? [{ id: layoutIdOf(module), label: t("cpq.standardLayout") }] : []}
            onChange={(next) => {
              setLayout(next);
              setSubform("");
            }}
          />
          <Choose
            label={t("cpq.subform")}
            value={subform}
            options={module && layout ? [{ id: module, label: linesLabel(display, module) }] : []}
            onChange={setSubform}
          />
          <Labeled label={`${t("cpq.lookup")} *`}>
            {/* The lines have one lookup, so there is nothing to choose. */}
            <input
              readOnly
              disabled
              className={controlClass}
              value={subform ? t("cpq.productLookup") : t("cpq.none")}
            />
          </Labeled>
        </div>
        {price && (
          <>
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm text-text-muted">{`${t("cpq.price.type")} *`}</legend>
              {PRICE_RULE_TYPES.map((id) => (
                <label key={id} className="flex items-start gap-2 text-md text-text">
                  <input
                    type="radio"
                    name="price-rule-type"
                    className="mt-1"
                    checked={type === id}
                    onChange={() => {
                      setType(id);
                      setVolume("");
                    }}
                  />
                  <span>
                    {t(`cpq.price.types.${id}`)}
                    <span className="block text-sm text-text-muted">
                      {t(`cpq.price.typeHints.${id}`)}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            {type && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Choose
                  label={t("cpq.price.chooseField")}
                  value={field}
                  options={PRICE_FIELDS.map((id) => ({ id, label: t(`cpq.price.fields.${id}`) }))}
                  onChange={setField}
                />
                {type === "volume" && (
                  <Choose
                    label={t("cpq.price.volumeField")}
                    value={volume}
                    options={[{ id: "Quantity" as const, label: t("cpq.price.quantity") }]}
                    onChange={setVolume}
                  />
                )}
              </div>
            )}
          </>
        )}
        <Labeled label={t("cpq.description")}>
          <textarea
            rows={2}
            className={controlClass}
            maxLength={CPQ_LIMITS.description}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Labeled>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("cpq.cancel")}
          </Button>
          <Button type="submit" isDisabled={!ready}>
            {t("cpq.next")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
