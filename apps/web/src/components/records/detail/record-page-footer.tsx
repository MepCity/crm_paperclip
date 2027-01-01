"use client";

import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { type CanvasChoice, CanvasViewChoice } from "@/modules/canvas/view-choice";

export interface RecordPageFooterProps {
  onAddRelatedList?: () => void;
  /** The page design of the reader's profile, which they may use or leave. */
  canvas?: CanvasChoice;
  /** Starts a new page design; absent without the right to customize. */
  onCreatePage?: () => void;
}

export function RecordPageFooter({
  onAddRelatedList,
  canvas,
  onCreatePage,
}: RecordPageFooterProps = {}) {
  const t = useUiTranslations();
  return (
    <footer
      role="contentinfo"
      aria-label={t("recordUi.detail.footer")}
      data-record-footer
      // Keep the floating control in a blank lane above the strip at the bottom.
      style={{
        marginTop:
          "calc(var(--size-record-scroll-top) + var(--size-record-scroll-footer-gap) - var(--space-3))",
      }}
      className="detail-card flex flex-wrap items-center justify-between gap-3 min-h-(--size-record-page-strip-height) py-3 border-t border-panel-border"
    >
      <div className="flex items-center">
        <Button
          variant="secondary"
          size="compact"
          onPress={onAddRelatedList}
          laterModule={onAddRelatedList ? undefined : "M11"}
        >
          {t("records.chrome.addRelatedList")}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-(--size-record-page-action-gap)">
        <div className="flex items-center gap-2 text-md text-text">
          <span>{t("records.chrome.recordViews")}</span>
          <CanvasViewChoice
            canvas={canvas}
            label={t("records.chrome.recordViews")}
            designed={t("canvas.page.designed")}
            variant="recordSelector"
            size="pageSelector"
            className="flex items-center gap-1.5"
            caretClassName="size-3 text-(--color-form-caret)"
          />
        </div>
        <Button
          variant="recordSecondary"
          size="pageAction"
          onPress={onCreatePage}
          laterModule={onCreatePage ? undefined : "M11"}
          unavailableReason={t("recordTools.page.noRight")}
          className="from-surface!"
        >
          {t("records.chrome.customRecordPage")}
        </Button>
      </div>
    </footer>
  );
}
