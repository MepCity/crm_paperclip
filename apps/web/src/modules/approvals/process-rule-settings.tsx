import { type ApprovalRule, MAX_APPROVER_EDIT_FIELDS } from "@crm/core/approvals/types";
import type { FieldDefinition } from "@crm/core/records";
import { controlClass } from "@/components/records/criteria/control-class";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

type RuleSettings = Pick<ApprovalRule, "approverEdit" | "editRejected" | "rejectionScope">;

export function ProcessRuleSettings({
  rule,
  module,
  fields,
  patchRule,
}: {
  rule: RuleSettings;
  module: string;
  fields: readonly FieldDefinition[];
  patchRule: (patch: Partial<RuleSettings>) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const labelClass = "mb-1 block text-sm font-semibold text-text";
  const wideControl = `${controlClass} w-full`;
  return (
    <>
      <label className="block">
        <span className={labelClass}>{t("approvals.rules.approverEdit")}</span>
        <select
          className={wideControl}
          value={rule.approverEdit.kind}
          onChange={(event) =>
            patchRule({
              approverEdit:
                event.target.value === "fields"
                  ? { kind: "fields", fields: [] }
                  : { kind: event.target.value === "all" ? "all" : "off" },
            })
          }
        >
          <option value="off">{t("approvals.rules.editOff")}</option>
          <option value="all">{t("approvals.rules.editAll")}</option>
          <option value="fields">{t("approvals.rules.editFields")}</option>
        </select>
      </label>
      {rule.approverEdit.kind === "fields" && (
        <fieldset className="grid max-h-64 gap-1 overflow-y-auto md:grid-cols-3">
          <legend className={labelClass}>{t("approvals.rules.chooseEditFields")}</legend>
          {fields
            .filter((field) => field.views.view && field.views.edit && !field.readOnly)
            .map((field) => {
              const selected = rule.approverEdit.kind === "fields" ? rule.approverEdit.fields : [];
              const checked = selected.includes(field.apiName);
              return (
                <label key={field.apiName} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && selected.length >= MAX_APPROVER_EDIT_FIELDS}
                    onChange={(event) =>
                      patchRule({
                        approverEdit: {
                          kind: "fields",
                          fields: event.target.checked
                            ? [...selected, field.apiName]
                            : selected.filter((name) => name !== field.apiName),
                        },
                      })
                    }
                  />
                  {display.getFieldLabel(module, field)}
                </label>
              );
            })}
        </fieldset>
      )}
      <Switch
        label={t("approvals.rules.editRejected")}
        isSelected={rule.editRejected}
        onChange={(editRejected) => patchRule({ editRejected })}
      />
      <label className="block">
        <span className={labelClass}>{t("approvals.rules.rejectionScope")}</span>
        <select
          className={wideControl}
          value={rule.rejectionScope}
          onChange={(event) =>
            patchRule({
              rejectionScope: event.target.value as ApprovalRule["rejectionScope"],
            })
          }
        >
          <option value="all">{t("approvals.rules.rejectAll")}</option>
          <option value="current">{t("approvals.rules.rejectCurrent")}</option>
          <option value="choose">{t("approvals.rules.rejectChoose")}</option>
        </select>
      </label>
    </>
  );
}
