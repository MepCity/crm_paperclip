"use client";

import type { SignalChoice } from "@crm/core/signals/model";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { signalName, signalService } from "./labels";

const PATH = "/crm/v2.2/signals/preferences";

/** What the signed-in person wants to hear of, among the signals that are switched on. */
export function SignalChoices({ orgSlug, onDone }: { orgSlug: string; onDone: () => void }) {
  const t = useUiTranslations();
  const [choices, setChoices] = useState<SignalChoice[] | null>(null);
  const [problem, setProblem] = useState<"load" | "save" | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let shown = true;
    apiFetch(orgSlug, PATH).then(
      (answer) => shown && setChoices((answer as { signals: SignalChoice[] }).signals),
      () => shown && setProblem("load"),
    );
    return () => {
      shown = false;
    };
  }, [orgSlug]);
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await apiFetch(orgSlug, PATH, {
        method: "PUT",
        body: { muted: choices?.filter(({ muted }) => muted).map(({ source }) => source) ?? [] },
      });
      onDone();
    } catch {
      setProblem("save");
    }
    setBusy(false);
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-text-muted">{t("signals.choicesHint")}</p>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {t(problem === "load" ? "signals.loadError" : "signals.saveError")}
        </p>
      )}
      {choices?.length === 0 && <p className="text-md text-text-muted">{t("signals.noneOn")}</p>}
      <div className="max-h-72 space-y-2 overflow-auto">
        {choices?.map((choice) => (
          <Checkbox
            key={choice.source}
            isSelected={!choice.muted}
            onChange={(wanted) =>
              setChoices(
                choices.map((one) =>
                  one.source === choice.source ? { ...one, muted: !wanted } : one,
                ),
              )
            }
            label={`${signalService(t, choice.source, choice.custom)}: ${signalName(t, choice.source, choice.custom)}`}
          />
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onPress={onDone}>
          {t("signals.cancel")}
        </Button>
        <Button size="sm" isDisabled={!choices?.length || busy} onPress={() => void save()}>
          {t("signals.save")}
        </Button>
      </div>
    </div>
  );
}
