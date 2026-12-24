"use client";

import { ITEM_PAGES, REQUIRED_PAGES } from "@crm/core/configuration/kinds";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { setupCategories } from "@/modules/setup/setup-data";
import { usePageName } from "./page-names";

const inSetup = setupCategories.flatMap(({ id, items }) => {
  const pages = items
    .flatMap((item) => [item.id, ...(item.pages ?? []).map((page) => page.id)])
    .filter((page, at, all) => ITEM_PAGES.includes(page) && all.indexOf(page) === at);
  return pages.length ? [{ heading: `setup.categories.${id}` as MessageKey, pages }] : [];
});
const listed = new Set(inSetup.flatMap(({ pages }) => pages));
/** The settings menu as far as a sandbox can take its items along. */
export const ITEM_GROUPS: readonly { heading: MessageKey; pages: readonly string[] }[] = [
  ...inSetup,
  {
    heading: "dataAdmin.sandbox.mainMenu",
    pages: ITEM_PAGES.filter((page) => !listed.has(page)),
  },
];

export function ItemTree({
  value,
  onDone,
  onCancel,
}: {
  value: readonly string[];
  onDone: (pages: string[]) => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const pageName = usePageName();
  const hint = useId();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set([...value, ...REQUIRED_PAGES]),
  );
  const set = (pages: readonly string[], on: boolean) =>
    setChosen((before) => {
      const next = new Set(before);
      for (const page of pages)
        if (on || REQUIRED_PAGES.includes(page)) next.add(page);
        else next.delete(page);
      return next;
    });
  return (
    <div className="space-y-4">
      <div className="max-h-[55vh] space-y-4 overflow-auto rounded-md border border-border p-4">
        {ITEM_GROUPS.map(({ heading, pages }) => {
          const count = pages.filter((page) => chosen.has(page)).length;
          return (
            <fieldset key={heading} className="space-y-2">
              <legend className="sr-only">{t(heading)}</legend>
              <Checkbox
                label={t(heading)}
                labelClassName="font-semibold"
                isSelected={count === pages.length}
                isIndeterminate={count > 0 && count < pages.length}
                isDisabled={pages.every((page) => REQUIRED_PAGES.includes(page))}
                onChange={(on) => set(pages, on)}
              />
              <div className="grid gap-2 ps-6 sm:grid-cols-2">
                {pages.map((page) => (
                  <Checkbox
                    key={page}
                    label={pageName(page)}
                    isSelected={chosen.has(page)}
                    isDisabled={REQUIRED_PAGES.includes(page)}
                    aria-describedby={REQUIRED_PAGES.includes(page) ? hint : undefined}
                    onChange={(on) => set([page], on)}
                  />
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
      <p id={hint} className="text-sm text-text-muted">
        {t("dataAdmin.sandbox.always", {
          pages: REQUIRED_PAGES.map(pageName).join(", "),
        })}
      </p>
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onCancel}>
          {t("dataAdmin.sandbox.cancel")}
        </Button>
        <Button onPress={() => onDone(ITEM_PAGES.filter((page) => chosen.has(page)))}>
          {t("dataAdmin.sandbox.done")}
        </Button>
      </div>
    </div>
  );
}
