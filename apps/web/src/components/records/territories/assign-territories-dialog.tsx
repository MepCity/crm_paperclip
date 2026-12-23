"use client";

import type { ModuleApiName } from "@crm/core/records";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { changeError } from "./territory-card";
import { useAssignTerritories, useTerritoryChoices } from "./use-territories";

/** Puts every selected record in the chosen territories, or takes them out. */
export function AssignTerritoriesDialog({
  module,
  recordIds,
  onClose,
  onDone,
}: {
  module: ModuleApiName;
  recordIds: readonly string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const choices = useTerritoryChoices(module, true);
  const assign = useAssignTerritories(module);
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const offered = choices.data?.filter(({ assignable }) => assignable);

  async function submit() {
    setError(null);
    try {
      await assign.mutateAsync({ ids: recordIds, [mode]: chosen });
      onDone();
    } catch (refused) {
      setError(changeError(refused, t("common.error")));
    }
  }
  return (
    <DialogTrigger isOpen onOpenChange={(open) => !open && !assign.isPending && onClose()}>
      <Dialog title={t("territories.assignTitle")}>
        <div className="space-y-4">
          <p className="text-md text-text-muted">
            {t("territories.assignCount", { count: recordIds.length })}
          </p>
          <div className="flex gap-4">
            {(["add", "remove"] as const).map((option) => (
              <label key={option} className="flex items-center gap-2 text-md">
                <input
                  type="radio"
                  name="territory-mode"
                  checked={mode === option}
                  onChange={() => setMode(option)}
                />
                {t(`territories.mode.${option}`)}
              </label>
            ))}
          </div>
          {offered?.length === 0 && <p className="text-md">{t("territories.noneToGive")}</p>}
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {offered?.map(({ id, name, depth }) => (
              <label
                key={id}
                className="flex items-center gap-2 text-md"
                style={{ paddingInlineStart: `${depth * 1.5}rem` }}
              >
                <input
                  type="checkbox"
                  checked={chosen.includes(id)}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked
                        ? [...chosen, id]
                        : chosen.filter((other) => other !== id),
                    )
                  }
                />
                {name}
              </label>
            ))}
          </div>
          {(error || choices.isError) && (
            <p role="alert" className="text-sm text-danger">
              {error ?? t("common.error")}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" isDisabled={assign.isPending} onPress={onClose}>
              {t("territories.cancel")}
            </Button>
            <Button isDisabled={!chosen.length || assign.isPending} onPress={() => void submit()}>
              {t(mode === "add" ? "territories.assign" : "territories.remove")}
            </Button>
          </div>
        </div>
      </Dialog>
    </DialogTrigger>
  );
}
