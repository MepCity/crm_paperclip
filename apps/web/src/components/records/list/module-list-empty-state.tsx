"use client";

import { Button } from "@/components/ui/button";
import type { Icon } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";

export interface ModuleListEmptyStateProps {
  heading: string;
  text: string;
  /** What the module is for, side by side under the text. */
  cards?: readonly { heading: string; text: string; icon: Icon }[];
  /** Name of the button that creates the first record; "Create" when omitted. */
  createLabel?: string;
  onCreate: () => void;
  onImport: () => void;
}

/** Whole-list empty state of a module with no records: heading, text, Create and Import. */
export function ModuleListEmptyState({
  heading,
  text,
  cards,
  createLabel,
  onCreate,
  onImport,
}: ModuleListEmptyStateProps) {
  const t = useUiTranslations();
  return (
    <div className="flex flex-col items-start gap-3 p-8" data-testid="module-list-empty-state">
      <h2 className="text-lg font-semibold text-text">{heading}</h2>
      <p className="max-w-xl text-md text-text-muted">{text}</p>
      {cards ? (
        <ul className="my-3 grid w-full max-w-4xl gap-4 sm:grid-cols-3">
          {cards.map((card) => (
            <li key={card.heading} className="rounded-md border border-panel-border p-5">
              <card.icon aria-hidden className="size-6 text-primary" />
              <h3 className="mt-3 text-md font-semibold text-text">{card.heading}</h3>
              <p className="mt-1 text-md text-text-muted">{card.text}</p>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <Button variant="primary" onPress={onCreate}>
          {createLabel ?? t("common.actions.create")}
        </Button>
        <Button variant="primary" onPress={onImport}>
          {t("common.actions.import")}
        </Button>
      </div>
    </div>
  );
}
