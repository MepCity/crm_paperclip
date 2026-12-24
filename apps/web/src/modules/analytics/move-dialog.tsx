"use client";

import { useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { dashboardTitle } from "./labels";

/** Asks which dashboard a component goes to. */
export function MoveDialog({
  name,
  dashboards,
  onMove,
  onCancel,
}: {
  name: string;
  dashboards: readonly { id: string; name: string }[];
  onMove(to: string): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [to, setTo] = useState("");
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onCancel()}
      panelStyle={{ width: "min(480px, 95vw)" }}
    >
      <div className="space-y-5 p-8">
        <h2 id={titleId} className="text-xl font-semibold">
          {t("dashboards.card.move")}
        </h2>
        <p>{name}</p>
        <label className="block">
          <span className="mb-1 block">{t("dashboards.move.target")}</span>
          <select
            className={`${controlClass} w-full`}
            value={to}
            onChange={(event) => setTo(event.target.value)}
          >
            <option value="" disabled>
              {t("dashboards.move.choose")}
            </option>
            {dashboards.map((item) => (
              <option key={item.id} value={item.id}>
                {dashboardTitle(item, t)}
              </option>
            ))}
          </select>
        </label>
        <footer className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button isDisabled={!to} onPress={() => onMove(to)}>
            {t("dashboards.move.confirm")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
