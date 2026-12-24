"use client";

import {
  CONFLICT_CHECKS,
  CONFLICT_MODULES,
  fits,
  MAPPING_REQUIRED,
  MAPPING_TARGETS,
  type MappingTarget,
  REVIEWERS_MAX,
  type RegistrationSettings,
} from "@crm/core/partners/registration-model";
import type { FieldDefinition } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";
import { saveRegistrationSettings } from "./review-actions";
import { Problem } from "./shared";

export interface RegistrationForm {
  settings: RegistrationSettings;
  sources: FieldDefinition[];
  targets: Record<MappingTarget, FieldDefinition[]>;
  people: { id: string; name: string }[];
}

const toggled = <T,>(all: readonly T[], one: T, on: boolean): T[] =>
  on ? [...all, one] : all.filter((other) => other !== one);

/** How registered deals are compared, who decides about them and what they become. */
export function RegistrationSettingsForm({
  orgSlug,
  form,
}: {
  orgSlug: string;
  form: RegistrationForm;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const metadata = useMetadataDisplayAdapter();
  const [settings, setSettings] = useState(form.settings);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result<void> | null>(null);
  const change = (next: Partial<RegistrationSettings>) => {
    setResult(null);
    setSettings((now) => ({ ...now, ...next }));
  };
  const group = "space-y-2";
  const heading = "font-semibold text-text";
  const help = "text-sm text-text-muted";
  return (
    <div className="space-y-6">
      <Link href={`/crm/${orgSlug}/settings/partner-programs`}>{t("partners.program.back")}</Link>
      <h3 className="text-lg font-semibold text-text">{t("partners.registration.title")}</h3>
      <section className={group} aria-label={t("partners.registration.checks")}>
        <h4 className={heading}>{t("partners.registration.checks")}</h4>
        <p className={help}>{t("partners.registration.checksHelp")}</p>
        {CONFLICT_CHECKS.map((check) => (
          <Checkbox
            key={check}
            label={t(`partners.registration.check.${check}`)}
            isSelected={settings.checks.includes(check)}
            onChange={(on) => change({ checks: toggled(settings.checks, check, on) })}
          />
        ))}
      </section>
      <section className={group} aria-label={t("partners.registration.modules")}>
        <h4 className={heading}>{t("partners.registration.modules")}</h4>
        {CONFLICT_MODULES.map((module) => (
          <Checkbox
            key={module}
            label={metadata.getModulePlural(module)}
            isSelected={settings.modules.includes(module)}
            onChange={(on) => change({ modules: toggled(settings.modules, module, on) })}
          />
        ))}
      </section>
      <section className={group} aria-label={t("partners.registration.reviewers")}>
        <h4 className={heading}>{t("partners.registration.reviewers")}</h4>
        <p className={help}>{t("partners.registration.reviewersHelp", { count: REVIEWERS_MAX })}</p>
        {form.people.map(({ id, name }) => (
          <Checkbox
            key={id}
            label={name}
            isSelected={settings.reviewers.includes(id)}
            isDisabled={
              !settings.reviewers.includes(id) && settings.reviewers.length >= REVIEWERS_MAX
            }
            onChange={(on) => change({ reviewers: toggled(settings.reviewers, id, on) })}
          />
        ))}
      </section>
      <section className={group} aria-label={t("partners.registration.mapping")}>
        <h4 className={heading}>{t("partners.registration.mapping")}</h4>
        <p className={help}>{t("partners.registration.mappingHelp")}</p>
        <div className="grid gap-6 lg:grid-cols-2">
          {MAPPING_TARGETS.map((target) => (
            <fieldset key={target} className="space-y-2">
              <legend className="font-semibold text-text">
                {metadata.getModuleSingular(target)}
              </legend>
              {form.targets[target].map((field) => {
                const name = metadata.getFieldLabel(target, field);
                const needed = MAPPING_REQUIRED[target].includes(field.apiName);
                return (
                  <div key={field.apiName} className="flex items-center justify-between gap-3">
                    <span className="text-sm text-text">
                      {name}
                      {needed && <span className="text-danger"> *</span>}
                    </span>
                    <Choice
                      hideLabel
                      label={`${metadata.getModuleSingular(target)}: ${name}`}
                      value={settings.mapping[target][field.apiName] ?? ""}
                      options={[
                        ...(needed ? [] : [{ id: "", label: t("partners.registration.nothing") }]),
                        ...form.sources
                          .filter((source) => fits(source, field))
                          .map((source) => ({
                            id: source.apiName,
                            label: metadata.getFieldLabel("Deal_Registrations", source),
                          })),
                      ]}
                      onChange={(from) => {
                        const { [field.apiName]: _, ...rest } = settings.mapping[target];
                        change({
                          mapping: {
                            ...settings.mapping,
                            [target]: from ? { ...rest, [field.apiName]: from } : rest,
                          },
                        });
                      }}
                    />
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
      </section>
      <Problem result={result} />
      {result?.ok && (
        <p role="status" className="text-sm text-success">
          {t("partners.portal.saved")}
        </p>
      )}
      <Button
        isPending={pending}
        onPress={async () => {
          setPending(true);
          setResult(await saveRegistrationSettings(orgSlug, settings).catch(() => NO_ANSWER));
          setPending(false);
          router.refresh();
        }}
      >
        {t("common.actions.save")}
      </Button>
    </div>
  );
}
