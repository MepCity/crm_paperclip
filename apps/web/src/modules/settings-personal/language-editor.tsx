"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TimeZoneSelect, timeZoneLabel } from "@/components/ui/time-zone-select";
import type { ActionState } from "@/lib/action";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { supportedLanguage, type UiLanguage } from "@/i18n/resolve-language";

/** Language and time zone are the user's own; the number and date notation is the organization's. */
export function LanguageEditor({
  timeZone,
  onSaveTimeZone,
  onClose,
}: {
  timeZone: { organization: string; personal: string | null };
  onSaveTimeZone(timeZone: string): Promise<ActionState>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const current = useUiLanguage();
  const [language, setLanguage] = useState<UiLanguage>(current);
  const [zone, setZone] = useState(timeZone.personal ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const router = useRouter();
  async function save() {
    setPending(true);
    setError(false);
    try {
      const response = await fetch("/api/personal-settings/language", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language }),
      });
      if (!response.ok) throw new Error("SaveFailed");
      if (zone !== (timeZone.personal ?? "")) {
        const saved = await onSaveTimeZone(zone);
        if (saved.status !== "success") throw new Error("SaveFailed");
      }
      router.refresh();
      onClose();
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <label htmlFor="ui-language">{t("settings.language")}</label>
      <select
        id="ui-language"
        value={language}
        disabled={pending}
        onChange={(event) => setLanguage(supportedLanguage(event.target.value) ?? current)}
      >
        <option value="en">English</option>
        <option value="tr">Türkçe</option>
      </select>
      <label htmlFor="personal-time-zone">{t("settings.timeZone")}</label>
      <TimeZoneSelect
        id="personal-time-zone"
        value={zone}
        onChange={setZone}
        disabled={pending}
        emptyLabel={t("settings.organizationTimeZone", {
          zone: timeZoneLabel(timeZone.organization),
        })}
      />
      {error && <p role="alert">{t("settings.saveError")}</p>}
      <div className="flex gap-2">
        <Button onPress={() => void save()} isPending={pending}>
          {t("common.actions.save")}
        </Button>
        <Button variant="secondary" isDisabled={pending} onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
      </div>
    </div>
  );
}
