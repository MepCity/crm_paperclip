"use client";

import type { ProductForLine } from "@crm/core/records/line-items";
import { sameText } from "@crm/core/text";
import { useEffect, useId, useRef, useState } from "react";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";

interface ProductHit extends ProductForLine {
  Product_Code?: string | null;
}

export interface ProductPickerProps {
  value: { id: string; name?: string } | null;
  label: string;
  disabled?: boolean;
  invalid?: boolean;
  onPick: (product: ProductForLine) => void;
}

/** Lookup of active products (ADR 0016 §6): type to search, pick from the list. */
export function ProductPicker({ value, label, disabled, invalid, onPick }: ProductPickerProps) {
  const t = useUiTranslations();
  const service = useOptionalClientRecordService();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [hits, setHits] = useState<ProductHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(-1);
  /** Typed text that named no product; it stays visible so the row does not look untouched. */
  const [unmatched, setUnmatched] = useState("");
  const viewId = useRef<string | null>(null);

  useEffect(() => {
    if (!open || !service) return;
    let live = true;
    setLoading(true);
    void (async () => {
      try {
        if (!viewId.current) {
          const views = await service.listViews("Products");
          viewId.current = (views.find((view) => view.isDefault) ?? views[0])?.id ?? null;
        }
        if (!viewId.current) return;
        const result = await service.list("Products", {
          viewId: viewId.current,
          page: 1,
          perPage: 10,
          search: text.trim() || undefined,
          filters: { field: "Product_Active", comparator: "equal", value: true },
        });
        if (!live) return;
        // Untouched, Enter picks nothing; a search highlights its first hit.
        setActive(text.trim() ? 0 : -1);
        setHits(result.records.map((record) => ({ id: record.id, ...record.fields })) as never);
      } catch {
        if (live) setHits([]);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [open, text, service]);

  const pick = (hit: ProductHit) => {
    setUnmatched("");
    setOpen(false);
    onPick(hit);
  };
  const leave = () => {
    const typed = text.trim();
    const exact = hits.filter((hit) => hit.Product_Name && sameText(hit.Product_Name, typed));
    if (typed && !loading && exact.length === 1 && exact[0]) pick(exact[0]);
    // With a product already chosen the entry goes back to its name.
    else setUnmatched(value ? "" : typed);
    setOpen(false);
  };

  return (
    <div className="line-items__product">
      <div className="line-items__product-box">
        <input
          type="text"
          className="line-items__input"
          aria-label={label}
          aria-invalid={invalid || Boolean(unmatched) || undefined}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && hits[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          disabled={disabled}
          value={open ? text : (value?.name ?? unmatched)}
          placeholder={t("recordUi.lineItems.searchProduct")}
          onFocus={() => {
            setText(unmatched);
            setOpen(true);
          }}
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
          }}
          onBlur={leave}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
            else if (!open || !hits.length) return;
            else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const down = event.key === "ArrowDown";
              setActive((index) =>
                index < 0 && !down
                  ? hits.length - 1
                  : (index + (down ? 1 : hits.length - 1)) % hits.length,
              );
            } else if (event.key === "Enter" && !loading && hits[active]) {
              event.preventDefault();
              pick(hits[active]);
            }
          }}
        />
        <Icons.recordLookup module="Products" className="line-items__product-icon" aria-hidden />
      </div>
      {open && (
        <div id={listId} className="line-items__menu">
          {loading && hits.length === 0 ? (
            <p className="line-items__menu-note">{t("records.chrome.loadingMore")}</p>
          ) : hits.length === 0 ? (
            <p className="line-items__menu-note">{t("recordUi.lineItems.noProducts")}</p>
          ) : (
            hits.map((hit, index) => (
              <div key={hit.id}>
                <button
                  id={`${listId}-${index}`}
                  type="button"
                  tabIndex={-1}
                  data-active={index === active || undefined}
                  className="line-items__menu-item"
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => pick(hit)}
                >
                  <span>{hit.Product_Name}</span>
                  {hit.Product_Code ? (
                    <span className="line-items__menu-meta">{hit.Product_Code}</span>
                  ) : null}
                </button>
              </div>
            ))
          )}
        </div>
      )}
      {unmatched && !open && !value ? (
        <p role="alert" className="line-items__menu-note">
          {t("records.lineItems.noMatchingProduct", { name: unmatched })}
        </p>
      ) : null}
    </div>
  );
}
