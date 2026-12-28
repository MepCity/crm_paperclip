"use client";

import type { ModuleMetadata, ModuleRecordReference, RecordData } from "@crm/core/records";
import type { ProductForLine } from "@crm/core/records/line-items";
import { sameText } from "@crm/core/text";
import { useEffect, useId, useRef, useState } from "react";
import { Popover } from "react-aria-components";
import { QuickCreateDialog } from "@/components/records/form/quick-create-dialog";
import { SelectRecordDialog } from "@/components/records/form/record-picker";
import type { SelectRecordDialogProps } from "@/components/records/form/select-record-dialog";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModulePermission } from "@/lib/access";
import { readDefaultViewId } from "@/lib/api/client/default-view";
import { useUserNames } from "@/lib/api/client/hooks";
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
  onSearchText?: (text: string) => void;
}

/** Only a picker with a record service opens it, so the member names can be asked for. */
function ProductWindow(
  props: Pick<SelectRecordDialogProps & { selection?: "single" }, "selectedId" | "onCancel"> & {
    onDone: (reference: ModuleRecordReference) => void;
  },
) {
  const ownerNames = useUserNames();
  return (
    <SelectRecordDialog
      {...props}
      module="Products"
      chrome="observed"
      ownerNames={ownerNames}
      nameField="Product_Name"
      baseFilters={{ field: "Product_Active", comparator: "equal", value: true }}
    />
  );
}

/** Lookup of active products (ADR 0016 §6): type to search, or pick in the product window. */
export function ProductPicker({
  value,
  label,
  disabled,
  invalid,
  onPick,
  onSearchText,
}: ProductPickerProps) {
  const t = useUiTranslations();
  const service = useOptionalClientRecordService();
  const listId = useId();
  /** The list may close by itself (the page scrolled); the typed text stays while the entry is edited. */
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [hits, setHits] = useState<ProductHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(-1);
  /** Typed text that named no product; it stays visible so the row does not look untouched. */
  const [unmatched, setUnmatched] = useState("");
  const viewId = useRef<string | null>(null);
  const mayCreate = useModulePermission("Products", "create");
  const adapter = useMetadataDisplayAdapter();
  const canAddProduct = Boolean(mayCreate && service);
  const optionCount = hits.length + Number(canAddProduct);
  const singular = adapter.getModuleSingular("Products", "Product");
  /** The product window, or the few fields of a new product. */
  const [dialog, setDialog] = useState<"choose" | ModuleMetadata | null>(null);
  /** Leaving the entry for a window is not leaving the line. */
  const leaving = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !service) return;
    let live = true;
    setLoading(true);
    void (async () => {
      try {
        if (!viewId.current) {
          viewId.current = await readDefaultViewId(service, "Products");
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
        setActive(text.trim() && result.records.length ? 0 : -1);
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
    setEditing(false);
    onPick(hit);
  };
  const openDialog = (next: "choose" | ModuleMetadata) => {
    leaving.current = true;
    input.current?.blur();
    leaving.current = false;
    setOpen(false);
    setEditing(false);
    setDialog(next);
  };
  const newProduct = async () => {
    const metadata = await service?.getModule("Products").catch(() => null);
    if (metadata) openDialog(metadata);
  };
  /** A window gives back a name and an id; the line needs the product's price and taxes too. */
  const pickById = async (id: string) => {
    const record = await service?.get("Products", id).catch(() => null);
    setDialog(null);
    if (record) pickRecord(record);
  };
  const pickRecord = (record: RecordData) =>
    pick({ id: record.id, ...record.fields } as unknown as ProductHit);
  const leave = () => {
    if (leaving.current || !editing) return;
    const typed = text.trim();
    const exact = hits.filter((hit) => hit.Product_Name && sameText(hit.Product_Name, typed));
    if (typed && !loading && exact.length === 1 && exact[0]) pick(exact[0]);
    // With a product already chosen the entry goes back to its name.
    else setUnmatched(value ? "" : typed);
    setOpen(false);
    setEditing(false);
  };

  return (
    <div className="line-items__product">
      <div className="line-items__product-box" ref={box}>
        <input
          ref={input}
          type="text"
          className="line-items__input"
          aria-label={label}
          aria-invalid={invalid || Boolean(unmatched) || undefined}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={
            open && active >= 0 && active < optionCount ? `${listId}-${active}` : undefined
          }
          autoComplete="off"
          disabled={disabled}
          value={editing ? text : (value?.name ?? unmatched)}
          onFocus={() => {
            setText(unmatched);
            setEditing(true);
            setOpen(true);
          }}
          onChange={(event) => {
            setText(event.target.value);
            setEditing(true);
            if (!value) onSearchText?.(event.target.value);
            setOpen(true);
          }}
          onBlur={leave}
          onKeyDown={(event) => {
            if (event.key === "Escape" && (open || editing)) {
              event.preventDefault();
              event.stopPropagation();
              if (open) setUnmatched(value ? "" : text.trim());
              setOpen(false);
              setEditing(false);
            } else if (!open || optionCount === 0) return;
            else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const down = event.key === "ArrowDown";
              setActive((index) =>
                index < 0 && !down
                  ? optionCount - 1
                  : (index + (down ? 1 : optionCount - 1)) % optionCount,
              );
            } else if (event.key === "Enter" && !loading && active >= 0) {
              const hit = hits[active];
              if (hit) {
                event.preventDefault();
                pick(hit);
              } else if (canAddProduct && active === hits.length) {
                event.preventDefault();
                void newProduct();
              }
            }
          }}
        />
        <button
          type="button"
          className="line-items__product-icon"
          aria-label={t("recordUi.picker.choose", { module: singular })}
          disabled={disabled || !service}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => openDialog("choose")}
        >
          <Icons.recordLookup module="Products" aria-hidden />
        </button>
      </div>
      {open && (
        <Popover
          className="line-items__menu"
          triggerRef={box}
          placement="bottom start"
          style={{ width: box.current?.offsetWidth }}
          isOpen
          isNonModal
          onOpenChange={setOpen}
        >
          <div id={listId}>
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
                    aria-label={
                      hit.Product_Code ? `${hit.Product_Name} (${hit.Product_Code})` : undefined
                    }
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => pick(hit)}
                  >
                    <span>{hit.Product_Name}</span>
                    {hit.Product_Code ? (
                      <span className="line-items__menu-meta">({hit.Product_Code})</span>
                    ) : null}
                  </button>
                </div>
              ))
            )}
            {canAddProduct ? (
              <button
                type="button"
                tabIndex={-1}
                id={`${listId}-${hits.length}`}
                data-active={active === hits.length || undefined}
                className="line-items__menu-item line-items__menu-new"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void newProduct()}
              >
                {t("recordUi.picker.newRecord", { module: singular })}
              </button>
            ) : null}
          </div>
        </Popover>
      )}
      {dialog === "choose" ? (
        <ProductWindow
          selectedId={value?.id}
          onCancel={() => setDialog(null)}
          onDone={(reference) => void pickById(reference.id)}
        />
      ) : dialog ? (
        <QuickCreateDialog
          module="Products"
          metadata={dialog}
          nameField="Product_Name"
          initialName={text}
          onCancel={() => setDialog(null)}
          onCreated={(record) => {
            setDialog(null);
            pickRecord(record);
          }}
        />
      ) : null}
      {unmatched && !editing && !value ? (
        <p role="alert" className="line-items__menu-note">
          {t("records.lineItems.noMatchingProduct", { name: unmatched })}
        </p>
      ) : null}
    </div>
  );
}
