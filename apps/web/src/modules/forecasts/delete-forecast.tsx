"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ForecastActions } from "./port";
import { reasons, useForecastAction } from "./use-forecast-action";

export function DeleteForecast({
  id,
  name,
  remove,
  onDeleted,
}: {
  id: string;
  name: string;
  remove: ForecastActions["remove"];
  onDeleted?(): void;
}) {
  const t = useUiTranslations();
  const [asking, setAsking] = useState(false);
  const { pending, failure, run } = useForecastAction({ leaves: onDeleted !== undefined });
  return (
    <>
      <Button variant="ghost" size="sm" onPress={() => setAsking(true)}>
        {t("forecasts.delete")}
      </Button>
      {asking && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("forecasts.deleteTitle", { name })}
          message={t("forecasts.deleteText")}
          confirmLabel={t("forecasts.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={pending}
          errorMessage={reasons(failure).join(" ") || null}
          onOpenChange={(open) => !open && setAsking(false)}
          onConfirm={async () => {
            if ((await run(() => remove(id))) === false) return;
            setAsking(false);
            onDeleted?.();
          }}
        />
      )}
    </>
  );
}
