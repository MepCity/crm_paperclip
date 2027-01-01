"use client";

import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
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
  onCreatePage,
}: {
  pinBottom?: boolean;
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
      <Button
        type="button"
        variant="ghost"
        size="md"
        laterModule="M11"
        className="record-form-standard-view"
      >
        {t("records.chrome.standardView")}
        <Icons.chevronDown className="record-form-standard-view__icon" aria-hidden />
      </Button>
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
