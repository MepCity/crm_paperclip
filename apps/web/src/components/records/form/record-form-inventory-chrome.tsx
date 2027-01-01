"use client";

import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { type CanvasChoice, CanvasViewChoice } from "@/modules/canvas/view-choice";
import "@/components/parts.css";

/** Writes browser code for this form; without `onPress` the reader has no right to. */
export function RecordFormClientScriptTab({ onPress }: { onPress?: () => void }) {
  const t = useUiTranslations();
  return (
    <Button
      type="button"
      variant="ghost"
      size="md"
      onPress={onPress}
      laterModule={onPress ? undefined : "M11"}
      unavailableReason={t("recordTools.page.noRight")}
      className="record-form-client-script-tab"
      aria-label={t("setup.items.client-script")}
    >
      <Icons.chevronLeft className="record-form-client-script-tab__icon" aria-hidden />
      <span className="record-form-client-script-tab__label">{t("setup.items.client-script")}</span>
    </Button>
  );
}

export function RecordFormInventoryFooter({
  pinBottom = false,
  canvas,
  onCreatePage,
}: {
  pinBottom?: boolean;
  /** The form design of the reader's profile, which they may use or leave. */
  canvas?: CanvasChoice;
  /** Starts a new form design; absent without the right to customize. */
  onCreatePage?: () => void;
}) {
  const t = useUiTranslations();
  return (
    <footer
      className="record-form-inventory-footer"
      data-pin-bottom={pinBottom || undefined}
      data-record-form-inventory-footer
    >
      <span className="record-form-inventory-footer__label">
        {t("records.chrome.createFormViews")}
      </span>
      <CanvasViewChoice
        canvas={canvas}
        label={t("records.chrome.createFormViews")}
        designed={canvas?.design?.name ?? ""}
        placement="top start"
        variant="ghost"
        size="md"
        className="record-form-standard-view"
        caretClassName="record-form-standard-view__icon"
      />
      <Button
        type="button"
        variant="ghost"
        size="md"
        onPress={onCreatePage}
        laterModule={onCreatePage ? undefined : "M11"}
        unavailableReason={t("recordTools.page.noRight")}
      >
        {t("records.chrome.customForm")}
      </Button>
    </footer>
  );
}

export function RecordFormEditPageLayoutLink({ onPress }: { onPress: () => void }) {
  const t = useUiTranslations();
  return (
    <Button
      type="button"
      variant="ghost"
      size="md"
      onPress={onPress}
      className="record-form-edit-page-layout"
    >
      {t("records.actions.editPageLayout")}
    </Button>
  );
}
