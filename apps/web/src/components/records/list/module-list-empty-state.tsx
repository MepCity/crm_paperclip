"use client";

import { Button } from "@/components/ui/button";
import { type IntroFeature, IntroPage } from "@/components/ui/intro-page";
import { useUiTranslations } from "@/i18n/client-provider";

export interface ModuleListEmptyStateProps {
  heading: string;
  text?: string;
  /** What the module is for, side by side under the text. */
  cards?: readonly IntroFeature[];
  /** Name of the button that creates the first record; "Create" when omitted. */
  createLabel?: string;
  /** Left out for a person without the right to it. */
  onCreate?: () => void;
  onImport?: () => void;
}

/** The page of a module without records: heading, text, Create and Import on one card. */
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
    <IntroPage
      data-testid="module-list-empty-state"
      heading={heading}
      text={text}
      features={
        cards ??
        (["organize", "find", "update"] as const).map((feature) => ({
          heading: t(`records.begin.${feature}.heading`),
          text: t(`records.begin.${feature}.text`),
        }))
      }
    >
      {onCreate || onImport ? (
        <div className="flex flex-col items-center gap-2">
          {onCreate ? (
            <Button variant="primary" onPress={onCreate}>
              {createLabel ?? t("common.actions.create")}
            </Button>
          ) : null}
          {onImport ? (
            <Button variant={onCreate ? "secondary" : "primary"} onPress={onImport}>
              {t("common.actions.import")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </IntroPage>
  );
}
