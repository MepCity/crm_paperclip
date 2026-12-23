"use client";

import type { LineChange, LineSuggestion } from "@crm/core/records/cpq";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { numberText } from "./line-item-model";
import { formatMoney } from "./money";

/**
 * Before a document is saved: what the product rules will change in its lines, and the products
 * that go with them. Nothing is stored until somebody goes on.
 */
export function ReviewLinesDialog({
  changes,
  suggestions,
  onCancel,
  onContinue,
}: {
  changes: readonly LineChange[];
  suggestions: readonly LineSuggestion[];
  onCancel: () => void;
  /** With the suggestions somebody chose. */
  onContinue: (chosen: readonly LineSuggestion[]) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const quantity = (value: number) => numberText(value, format);
  const title = t(changes.length ? "cpq.product.review" : "cpq.product.suggestTitle");
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="review-lines-title"
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      panelStyle={{ width: "min(760px, 95vw)" }}
    >
      <div className="space-y-5 p-8">
        <h2 id="review-lines-title" className="font-semibold text-text text-xl">
          {title}
        </h2>
        {changes.length > 0 && (
          <section aria-label={t("cpq.product.changes")} className="space-y-2">
            <p className="text-md text-text-muted">{t("cpq.product.reviewHint")}</p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("cpq.product.change")}</TableHead>
                  <TableHead>{t("cpq.product.product")}</TableHead>
                  <TableHead>{t("cpq.product.quantity")}</TableHead>
                  <TableHead>{t("cpq.product.rule")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {changes.map((change, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes while shown
                  <TableRow key={index}>
                    <TableCell>{t(`cpq.product.kindsOfChange.${change.kind}`)}</TableCell>
                    <TableCell>
                      {change.product}
                      {change.description !== undefined && (
                        <span className="block text-sm text-text-muted">{change.description}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {change.quantityBefore === undefined
                        ? quantity(change.quantity)
                        : `${quantity(change.quantityBefore)} → ${quantity(change.quantity)}`}
                    </TableCell>
                    <TableCell>{change.rule}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        )}
        {suggestions.length > 0 && (
          <section aria-label={t("cpq.product.suggested")} className="space-y-2">
            {changes.length > 0 && (
              <h3 className="font-semibold text-lg text-text">{t("cpq.product.suggestTitle")}</h3>
            )}
            <p className="text-md text-text-muted">{t("cpq.product.suggestHint")}</p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("cpq.product.product")}</TableHead>
                  <TableHead>{t("cpq.product.quantity")}</TableHead>
                  <TableHead>{t("cpq.product.unitPrice")}</TableHead>
                  <TableHead>{t("cpq.product.goesWith")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {suggestions.map(({ product, base, ...offer }) => (
                  <TableRow key={product.id}>
                    <TableCell>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label={t("cpq.product.suggestOne", { name: product.name })}
                          checked={chosen.has(product.id)}
                          onChange={(event) => {
                            const next = new Set(chosen);
                            if (event.target.checked) next.add(product.id);
                            else next.delete(product.id);
                            setChosen(next);
                          }}
                        />
                        {product.name}
                      </label>
                    </TableCell>
                    <TableCell>{quantity(offer.quantity)}</TableCell>
                    <TableCell>{formatMoney(offer.unitPrice, format)}</TableCell>
                    <TableCell>{base}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onCancel}>
            {t("cpq.cancel")}
          </Button>
          <Button
            onPress={() => onContinue(suggestions.filter(({ product }) => chosen.has(product.id)))}
          >
            {t(chosen.size ? "cpq.product.addChosen" : "cpq.product.continue")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
