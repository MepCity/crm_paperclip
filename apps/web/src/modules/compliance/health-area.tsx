"use client";

import type { MarkableModule } from "@crm/core/compliance";
import type { HealthInput, HealthSettings } from "@crm/core/compliance/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";
import { saveHealth } from "./actions";
import { Problem } from "./problem";

const LIMITS = ["ownApps", "thirdParty", "api", "export"] as const;

/** Which ways out fields marked as health data may not take (ADR 0042). */
export function HealthArea({
  orgSlug,
  initial,
  marked,
}: {
  orgSlug: string;
  initial: HealthSettings;
  marked: readonly MarkableModule[];
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [stored, setStored] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(stored);
  const set = (change: Partial<HealthInput>) => {
    setDraft({ ...draft, ...change });
    setSaved(false);
  };
  const save = async () => {
    const { revision, ...input } = draft;
    setPending(true);
    const outcome = await saveHealth(orgSlug, input, revision).catch(() => NO_ANSWER);
    setPending(false);
    setResult(outcome);
    setSaved(outcome.ok);
    if (!outcome.ok) return;
    setStored(outcome.value);
    setDraft(outcome.value);
  };
  return (
    <>
      <p className="max-w-3xl text-md text-text">{t("compliance.health.intro")}</p>
      <p className="max-w-3xl text-sm text-text-muted">{t("compliance.health.notAdvice")}</p>
      <Switch
        label={t("compliance.health.enable")}
        isSelected={draft.enabled}
        onChange={(enabled) => set({ enabled })}
      />
      <section aria-labelledby="health-limits" className="space-y-4">
        <h3 id="health-limits" className="text-lg font-semibold text-text">
          {t("compliance.health.process")}
        </h3>
        <p className="max-w-3xl text-sm text-text-muted">{t("compliance.health.processHelp")}</p>
        {LIMITS.map((name) => (
          <Switch
            key={name}
            label={t(`compliance.health.${name}`)}
            description={t(`compliance.health.${name}Help`)}
            isDisabled={!draft.enabled}
            isSelected={draft[name]}
            onChange={(on) => set({ [name]: on })}
          />
        ))}
      </section>
      <section aria-labelledby="health-fields" className="space-y-2">
        <h3 id="health-fields" className="text-lg font-semibold text-text">
          {t("compliance.health.fields")}
        </h3>
        <p className="max-w-3xl text-sm text-text-muted">
          {t(stored.enabled ? "compliance.health.fieldsHelp" : "compliance.health.fieldsOff")}{" "}
          {stored.enabled && (
            <Link href={`/crm/${orgSlug}/settings/modules`}>
              {t("compliance.health.openModules")}
            </Link>
          )}
        </p>
        {marked.length ? (
          <ul className="space-y-1 text-md text-text">
            {marked.map(({ module, fields }) => (
              <li key={module}>
                <strong>{display.getModulePlural(module)}:</strong>{" "}
                {fields.map((field) => display.adaptField(module, field).label).join(", ")}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-muted">{t("compliance.health.none")}</p>
        )}
      </section>
      <div className="sticky bottom-0 space-y-3 border-t border-border bg-surface py-4">
        <Problem result={result} />
        {saved && !changed && (
          <p role="status" className="text-sm text-success">
            {t("compliance.saved")}
          </p>
        )}
        <div className="flex gap-3">
          <Button isDisabled={!changed} isPending={pending} onPress={() => void save()}>
            {t("common.actions.save")}
          </Button>
          <Button
            variant="secondary"
            isDisabled={!changed || pending}
            onPress={() => {
              setDraft(stored);
              setResult(null);
            }}
          >
            {t("common.actions.cancel")}
          </Button>
        </div>
      </div>
    </>
  );
}
