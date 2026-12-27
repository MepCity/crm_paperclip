"use client";

import { productTaxNames } from "@crm/core/records/line-items";
import { type TaxDefinition, taxLabel } from "@crm/core/records/tax";
import { Pencil } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useState } from "react";
import { Button as AriaButton } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { currencySymbol } from "@/lib/records/record-format";
import type { TaxRates } from "./line-item-model";
import { formatMoney } from "./money";
import type { TaxesState } from "./use-taxes";

interface DraftPopupProps<T> {
  label: string;
  amount: number | null;
  disabled?: boolean;
  /** The committed choice; every opening starts from it. */
  value: T;
  onChange: (next: T) => void;
  children: (draft: T, setDraft: (next: T) => void) => ReactNode;
}

/** A popup that writes on Done and forgets on Cancel, Escape and a click outside. */
function DraftPopup<T>({ label, amount, disabled, value, onChange, children }: DraftPopupProps<T>) {
  const format = useFormat();
  const t = useUiTranslations();
  const [draft, setDraft] = useState<T | null>(null);
  const close = () => setDraft(null);
  const done = () => {
    if (draft !== null) onChange(draft);
    close();
  };
  // Enter in a box means Done. The popup is a portal, so the key must not reach the record form.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    event.stopPropagation();
    done();
  };
  return (
    <PopoverTrigger isOpen={draft !== null} onOpenChange={(open) => setDraft(open ? value : null)}>
      <AriaButton className="line-items__popup-trigger" isDisabled={disabled} aria-label={label}>
        <Pencil className="line-items__popup-pencil" aria-hidden />
        {formatMoney(amount ?? 0, format)}
      </AriaButton>
      <Popover title={label} placement="bottom end" contentClassName="line-items__popup">
        {draft !== null && (
          // biome-ignore lint/a11y/noStaticElementInteractions: Enter shortcut of the inputs inside
          <div className="line-items__popup" onKeyDown={onKeyDown}>
            {children(draft, setDraft)}
            <div className="line-items__popup-actions">
              <Button variant="secondary" size="sm" onPress={close}>
                {t("records.lineItems.cancel")}
              </Button>
              <Button size="sm" onPress={done}>
                {t("records.lineItems.done")}
              </Button>
            </div>
          </div>
        )}
      </Popover>
    </PopoverTrigger>
  );
}

export interface DiscountChoice {
  mode: "amount" | "percent";
  value: string;
}

export interface DiscountPopupProps extends DiscountChoice {
  label: string;
  /** Computed discount amount shown on the trigger. */
  amount: number | null;
  disabled?: boolean;
  onChange: (next: DiscountChoice) => void;
}

/** Discount popup: percent or amount (ADR 0016 §3). */
export function DiscountPopup({ label, mode, value, ...rest }: DiscountPopupProps) {
  const t = useUiTranslations();
  const unit = currencySymbol(useFormat());
  return (
    <DraftPopup<DiscountChoice> label={label} value={{ mode, value }} {...rest}>
      {(draft, setDraft) => (
        <>
          <div
            role="radiogroup"
            aria-label={t("recordUi.lineItems.popupType", { label })}
            className="line-items__popup-modes"
          >
            {(["percent", "amount"] as const).map((option) => (
              <label key={option} className="line-items__radio">
                <input
                  type="radio"
                  name={`${label}-mode`}
                  checked={draft.mode === option}
                  onChange={() => setDraft({ ...draft, mode: option })}
                />
                {option === "percent"
                  ? t("recordUi.lineItems.percent")
                  : t("recordUi.lineItems.amountIn", { unit })}
              </label>
            ))}
          </div>
          <input
            type="text"
            inputMode="decimal"
            className="line-items__input"
            aria-label={t("recordUi.lineItems.popupValue", { label })}
            value={draft.value}
            onChange={(event) => setDraft({ ...draft, value: event.target.value })}
          />
        </>
      )}
    </DraftPopup>
  );
}

export interface TaxPopupProps {
  label: string;
  selected: readonly string[];
  /** Every tax of the organisation. */
  taxes: readonly TaxDefinition[];
  /** Rates of the stored document; they stay as they are when a rate changes later. */
  rates?: TaxRates;
  /** Whether `taxes` is the real list already. */
  state?: TaxesState;
  amount: number | null;
  disabled?: boolean;
  /** A line's product (`null` before one is chosen); leave out for the document tax. */
  product?: { id: string } | null;
  onChange: (next: string[]) => void;
}

/**
 * Tax popup: checkboxes and percentages (ADR 0016 §4). A line offers its product's taxes, plus
 * the ones it already carries so they can be removed; the document offers every tax.
 */
export function TaxPopup({
  label,
  selected,
  product,
  taxes,
  rates,
  state = "ready",
  onChange,
  ...rest
}: TaxPopupProps) {
  return (
    <DraftPopup<readonly string[]>
      label={label}
      value={selected}
      onChange={(next) => onChange([...next])}
      {...rest}
    >
      {(draft, setDraft) => (
        <TaxChoices
          product={product}
          selected={selected}
          taxes={taxes}
          rates={rates}
          state={state}
          draft={draft}
          setDraft={setDraft}
        />
      )}
    </DraftPopup>
  );
}

/** The taxes of the product; `null` while they load, none when it cannot be read. */
function useProductTaxes(
  id: string | undefined,
  organisation: readonly TaxDefinition[],
): readonly string[] | null {
  const service = useOptionalClientRecordService();
  const [taxes, setTaxes] = useState<readonly string[] | null>(null);
  useEffect(() => {
    if (!id || !service) return setTaxes([]);
    let live = true;
    setTaxes(null);
    service.get("Products", id).then(
      (record) => live && setTaxes(productTaxNames(record.fields as never, organisation)),
      () => live && setTaxes([]),
    );
    return () => {
      live = false;
    };
  }, [id, service, organisation]);
  return taxes;
}

function TaxChoices({
  product,
  selected,
  taxes,
  rates,
  state,
  draft,
  setDraft,
}: {
  product?: { id: string } | null;
  selected: readonly string[];
  taxes: readonly TaxDefinition[];
  rates?: TaxRates;
  state: TaxesState;
  draft: readonly string[];
  setDraft: (next: readonly string[]) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const allowed = useProductTaxes(product?.id, taxes);
  const perLine = product !== undefined;
  if (state === "failed")
    return <p className="line-items__menu-note">{t("recordUi.lineItems.taxesFailed")}</p>;
  if (state === "loading" || (perLine && allowed === null))
    return <p className="line-items__menu-note">…</p>;
  const offered = [
    ...taxes,
    // A tax that was removed since stays on the documents that used it.
    ...selected.flatMap((name) =>
      taxes.some((tax) => tax.name === name) ? [] : [{ name, percentage: rates?.[name] ?? 0 }],
    ),
  ]
    .filter((tax) => !perLine || allowed?.includes(tax.name) || selected.includes(tax.name))
    .map((tax) => ({ ...tax, percentage: rates?.[tax.name] ?? tax.percentage }));
  const taxText = (tax: TaxDefinition) =>
    display.getPicklistOptionLabel("Products", "Tax", {
      storedValue: tax.name,
      displayValue: taxLabel(tax),
    });
  if (offered.length === 0)
    return (
      <p className="line-items__menu-note">
        {t(product ? "records.lineItems.noProductTaxes" : "records.lineItems.chooseProduct")}
      </p>
    );
  return (
    <ul className="line-items__tax-list">
      {offered.map((tax) => (
        <li key={tax.name}>
          <label className="line-items__radio">
            <input
              type="checkbox"
              checked={draft.includes(tax.name)}
              onChange={(event) =>
                setDraft(
                  event.target.checked
                    ? [...draft, tax.name]
                    : draft.filter((name) => name !== tax.name),
                )
              }
            />
            {taxText(tax)}
          </label>
        </li>
      ))}
    </ul>
  );
}
