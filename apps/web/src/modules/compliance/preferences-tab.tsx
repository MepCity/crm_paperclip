"use client";

import {
  COMPLIANCE_LIMITS,
  type ComplianceSettings,
  RESTRICTIONS,
  WITHOUT_CONSENT,
} from "@crm/core/compliance/model";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";

export function PreferencesTab({
  draft,
  onChange,
  onTurnOff,
}: {
  draft: ComplianceSettings;
  onChange: (next: ComplianceSettings) => void;
  onTurnOff: () => void;
}) {
  const t = useUiTranslations();
  const { consent } = draft;
  const set = (change: Partial<ComplianceSettings["consent"]>) =>
    onChange({ ...draft, consent: { ...consent, ...change } });
  return (
    <>
      <section aria-labelledby="compliance-times" className="space-y-4">
        <h3 id="compliance-times" className="text-lg font-semibold text-text">
          {t("compliance.preferences.times")}
        </h3>
        <div className="flex flex-wrap gap-6">
          <Labeled label={t("compliance.preferences.waitingDays")}>
            <input
              type="number"
              className={controlClass}
              min={1}
              max={COMPLIANCE_LIMITS.waitingDays}
              value={consent.waitingDays}
              onChange={(event) => set({ waitingDays: Math.trunc(Number(event.target.value)) })}
            />
          </Labeled>
          <Labeled label={t("compliance.preferences.validMonths")}>
            <input
              type="number"
              className={controlClass}
              min={1}
              max={COMPLIANCE_LIMITS.validMonths}
              placeholder={t("compliance.preferences.noEnd")}
              value={consent.validMonths ?? ""}
              onChange={(event) =>
                set({
                  validMonths: event.target.value ? Math.trunc(Number(event.target.value)) : null,
                })
              }
            />
          </Labeled>
        </div>
        <p className="max-w-3xl text-sm text-text-muted">{t("compliance.preferences.timesHelp")}</p>
      </section>
      <fieldset className="space-y-2">
        <legend className="text-lg font-semibold text-text">
          {t("compliance.preferences.without")}
        </legend>
        <p className="max-w-3xl text-sm text-text-muted">
          {t("compliance.preferences.withoutHelp")}
        </p>
        {WITHOUT_CONSENT.map((id) => (
          <label key={id} className="flex items-start gap-2 text-md text-text">
            <input
              type="radio"
              name="without"
              className="mt-1"
              checked={consent.without === id}
              onChange={() => set({ without: id })}
            />
            <span>{t(`compliance.preferences.${id}`)}</span>
          </label>
        ))}
        {consent.without === "restrict" && (
          <div className="ms-6 space-y-2">
            {RESTRICTIONS.map((what) => (
              <Checkbox
                key={what}
                label={t(`compliance.preferences.restricted.${what}`)}
                isSelected={consent.restricted[what]}
                onChange={(on) => set({ restricted: { ...consent.restricted, [what]: on } })}
              />
            ))}
          </div>
        )}
      </fieldset>
      <section aria-labelledby="compliance-off" className="space-y-2">
        <h3 id="compliance-off" className="text-lg font-semibold text-text">
          {t("compliance.off.heading")}
        </h3>
        <p className="max-w-3xl text-sm text-text-muted">{t("compliance.off.help")}</p>
        <Button variant="secondary" onPress={onTurnOff}>
          {t("compliance.off.button")}
        </Button>
      </section>
    </>
  );
}
