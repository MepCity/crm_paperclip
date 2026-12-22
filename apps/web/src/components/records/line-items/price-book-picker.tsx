"use client";

import type { ProductPriceBooks } from "@crm/core/records";
import { priceBookUnitPrice } from "@crm/core/records/price-books";
import { foldCase } from "@crm/core/text";
import { useState } from "react";
import { Button as AriaButton } from "react-aria-components";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { formatMoney } from "./money";

export type PriceBook = ProductPriceBooks["books"][number];

/** Icon beside the price: the active price books of the product with the price each one gives. */
export function PriceBookPicker({
  label,
  quantity,
  disabled,
  load,
  onPick,
}: {
  label: string;
  quantity: number;
  disabled?: boolean;
  load: () => Promise<ProductPriceBooks>;
  onPick: (book: PriceBook, unitPrice: number) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [open, setOpen] = useState(false);
  const [offer, setOffer] = useState<ProductPriceBooks | null>(null);
  const [search, setSearch] = useState("");
  const change = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setOffer(null);
    setSearch("");
    load().then(setOffer, () => setOffer({ listPrice: null, books: [] }));
  };
  const typed = foldCase(search.trim());
  const books = (offer?.books ?? []).filter((book) => foldCase(book.name).includes(typed));
  const listPrice = offer?.listPrice ?? 0;
  return (
    <PopoverTrigger isOpen={open} onOpenChange={change}>
      <AriaButton className="line-items__price-book" isDisabled={disabled} aria-label={label}>
        <Icons.bookOpen aria-hidden className="line-items__add-icon" />
      </AriaButton>
      <Popover
        title={t("commerce.priceBooks.choose")}
        placement="bottom end"
        contentClassName="line-items__popup"
      >
        <input
          type="search"
          className="line-items__input"
          aria-label={t("commerce.priceBooks.search")}
          placeholder={t("commerce.priceBooks.search")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {offer === null ? (
          <p className="line-items__menu-note">{t("records.chrome.loadingMore")}</p>
        ) : books.length === 0 ? (
          <p className="line-items__menu-note">{t("commerce.priceBooks.none")}</p>
        ) : (
          books.map((book) => {
            const price = priceBookUnitPrice(book, listPrice, quantity);
            return (
              <button
                key={book.id}
                type="button"
                className="line-items__menu-item"
                onClick={() => {
                  onPick(book, price);
                  setOpen(false);
                }}
              >
                <span>{book.name}</span>
                <span className="line-items__menu-meta">{formatMoney(price, format)}</span>
              </button>
            );
          })
        )}
      </Popover>
    </PopoverTrigger>
  );
}
