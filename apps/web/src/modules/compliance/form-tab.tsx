"use client";

import {
  COMPLIANCE_LIMITS,
  CONTACT_CHANNELS,
  type ComplianceSettings,
  type ConsentForm,
} from "@crm/core/compliance/model";
import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { TextArea } from "@/components/ui/text-area";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice } from "@/modules/automation-rules/controls";

const LANGUAGES = ["tr", "en"] as const;
const PARTS = ["purpose", "statement", "privacy", "extra"] as const;

export function FormTab({
  draft,
  onChange,
}: {
  draft: ComplianceSettings;
  onChange: (next: ComplianceSettings) => void;
}) {
  const t = useUiTranslations();
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]>("tr");
  const form = draft.forms[language];
  const set = (change: Partial<ConsentForm>) =>
    onChange({ ...draft, forms: { ...draft.forms, [language]: { ...form, ...change } } });
  return (
    <>
      <p className="max-w-3xl text-sm text-text-muted">{t("compliance.form.help")}</p>
      <p className="max-w-3xl rounded-md border border-border p-3 text-sm text-text">
        {t("compliance.form.noMail")}
      </p>
      <div className="w-fit">
        <Choice
          label={t("compliance.form.language")}
          value={language}
          options={LANGUAGES.map((id) => ({ id, label: t(`compliance.form.languages.${id}`) }))}
          onChange={setLanguage}
        />
      </div>
      <div className="max-w-3xl space-y-4">
        {PARTS.map((part) => (
          <TextArea
            key={`${language}-${part}`}
            label={t(`compliance.form.${part}`)}
            isRequired={part === "purpose" || part === "statement"}
            rows={3}
            maxLength={COMPLIANCE_LIMITS.text}
            value={form[part]}
            onChange={(value) => set({ [part]: value })}
          />
        ))}
        <fieldset className="space-y-2">
          <legend className="text-md text-text">{t("compliance.form.channels")}</legend>
          {CONTACT_CHANNELS.map((channel) => (
            <Checkbox
              key={channel}
              label={t(`compliance.channels.${channel}`)}
              isSelected={form.channels.includes(channel)}
              onChange={(on) =>
                set({
                  channels: CONTACT_CHANNELS.filter((one) =>
                    one === channel ? on : form.channels.includes(one),
                  ),
                })
              }
            />
          ))}
        </fieldset>
      </div>
    </>
  );
}
