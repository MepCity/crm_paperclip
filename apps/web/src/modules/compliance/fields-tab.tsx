"use client";

import type { MarkableModule } from "@crm/core/compliance";
import {
  CHANNELS,
  COMPLIANCE_LIMITS,
  type ComplianceSettings,
  LIMITS,
  PERSONAL_KINDS,
  type PersonalKind,
} from "@crm/core/compliance/model";
import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice } from "@/modules/automation-rules/controls";

const KINDS = ["none", ...PERSONAL_KINDS] as const;

export function FieldsTab({
  modules,
  draft,
  onChange,
}: {
  modules: readonly MarkableModule[];
  draft: ComplianceSettings;
  onChange: (next: ComplianceSettings) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const shown = modules.filter(({ module }) => draft.modules.includes(module));
  const [chosen, setChosen] = useState(shown[0]?.module ?? "");
  const current = shown.find(({ module }) => module === chosen) ?? shown[0];
  const marks = current ? (draft.fields[current.module] ?? {}) : {};
  const count = Object.keys(marks).length;
  const mark = (field: string, kind: PersonalKind | "none") => {
    if (!current) return;
    const { [field]: _old, ...rest } = marks;
    onChange({
      ...draft,
      fields: {
        ...draft.fields,
        [current.module]: kind === "none" ? rest : { ...rest, [field]: kind },
      },
    });
  };
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="text-lg font-semibold text-text">
          {t("compliance.fields.modules")}
        </legend>
        <p className="max-w-3xl text-sm text-text-muted">{t("compliance.fields.modulesHelp")}</p>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {modules.map(({ module }) => (
            <Checkbox
              key={module}
              label={display.getModulePlural(module)}
              isSelected={draft.modules.includes(module)}
              onChange={(on) =>
                onChange({
                  ...draft,
                  modules: on
                    ? [...draft.modules, module]
                    : draft.modules.filter((name) => name !== module),
                })
              }
            />
          ))}
        </div>
      </fieldset>
      <section aria-labelledby="compliance-limits" className="space-y-2">
        <h3 id="compliance-limits" className="text-lg font-semibold text-text">
          {t("compliance.limits.title")}
        </h3>
        <p className="max-w-3xl text-sm text-text-muted">{t("compliance.limits.help")}</p>
        <div className="flex flex-wrap gap-6">
          {CHANNELS.map((channel) => (
            <Choice
              key={channel}
              label={t(`compliance.limits.channels.${channel}`)}
              value={draft.limits[channel]}
              options={LIMITS.map((id) => ({ id, label: t(`compliance.limits.${id}`) }))}
              onChange={(limit) =>
                onChange({ ...draft, limits: { ...draft.limits, [channel]: limit } })
              }
            />
          ))}
        </div>
        <p className="max-w-3xl text-sm text-text-muted">{t("compliance.limits.apiNote")}</p>
      </section>
      {current && (
        <section aria-labelledby="compliance-fields" className="space-y-3">
          <h3 id="compliance-fields" className="text-lg font-semibold text-text">
            {t("compliance.fields.title")}
          </h3>
          <p className="max-w-3xl text-sm text-text-muted">{t("compliance.fields.help")}</p>
          <div className="flex flex-wrap items-end gap-4">
            <Choice
              label={t("compliance.fields.module")}
              value={current.module}
              options={shown.map(({ module }) => ({
                id: module,
                label: display.getModulePlural(module),
              }))}
              onChange={setChosen}
            />
            <p
              role="status"
              className={
                count > COMPLIANCE_LIMITS.fieldsPerModule
                  ? "pb-2 text-sm text-danger"
                  : "pb-2 text-sm text-text-muted"
              }
            >
              {t("compliance.fields.count", { count, max: COMPLIANCE_LIMITS.fieldsPerModule })}
            </p>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("compliance.fields.field")}</TableHead>
                <TableHead>{t("compliance.fields.kind")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={2} emptyMessage={t("compliance.fields.empty")}>
              {current.fields.map((field) => {
                const { label } = display.adaptField(current.module, field);
                return (
                  <TableRow key={field.apiName}>
                    <TableCell>{label}</TableCell>
                    <TableCell>
                      <Choice
                        hideLabel
                        label={t("compliance.fields.kindOf", { field: label })}
                        value={marks[field.apiName] ?? "none"}
                        options={KINDS.map((id) => ({
                          id,
                          label: t(`compliance.fields.kinds.${id}`),
                        }))}
                        onChange={(kind) => mark(field.apiName, kind)}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </section>
      )}
    </>
  );
}
