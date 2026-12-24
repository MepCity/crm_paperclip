"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";

/** The address of one component, to put into a message or another page. */
export function LinkDialog({ path, onClose }: { path: string; onClose(): void }) {
  const t = useUiTranslations();
  const titleId = useId();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const address = `${window.location.origin}${path}`;
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onClose()}
      panelStyle={{ width: "min(560px, 95vw)" }}
    >
      <div className="space-y-5 p-8">
        <h2 id={titleId} className="text-xl font-semibold">
          {t("dashboards.card.link")}
        </h2>
        <p className="text-text-muted">{t("dashboards.link.hint")}</p>
        <TextField label={t("dashboards.link.address")} value={address} isReadOnly />
        {state !== "idle" && (
          <p role="status">
            {t(state === "copied" ? "dashboards.link.copied" : "dashboards.link.failed")}
          </p>
        )}
        <footer className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.close")}
          </Button>
          <Button
            onPress={() =>
              void navigator.clipboard.writeText(address).then(
                () => setState("copied"),
                () => setState("failed"),
              )
            }
          >
            {t("dashboards.link.copy")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
