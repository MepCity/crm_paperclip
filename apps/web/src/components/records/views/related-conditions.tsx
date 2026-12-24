"use client";

import type { FieldCriterion, RelatedFilterModule, RelatedModuleFilter } from "@crm/core/records";
import { emailFilterFields } from "@crm/core/records/outside-filters";
import {
  MAX_RELATED_MODULE_CRITERIA,
  MAX_RELATED_MODULE_FILTERS,
  relatedFilterRelations,
  relatedFilterRowsOf,
} from "@crm/core/records/related-module-filters";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  type CriteriaRow,
  isRowComplete,
  leafFromRow,
  newRow,
  rowFromLeaf,
} from "@/components/records/criteria/criteria-draft";
import { CriterionRow } from "@/components/records/criteria/criterion-row";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleAllows } from "@/lib/access/module-allows";
import { usePermissions } from "@/lib/access/permissions";
import { useModule } from "@/lib/api/client/hooks";

export interface RelatedConditionDraft {
  id: number;
  module: RelatedFilterModule | "";
  presence: "with" | "without";
  rows: readonly CriteriaRow[];
  /** Set by the block, which knows the fields of the related records. */
  complete: boolean;
}

export const relatedDrafts = (
  stored: readonly RelatedModuleFilter[] | undefined,
  timeZone: string,
): RelatedConditionDraft[] =>
  (stored ?? []).map(({ module, presence, criteria }, index) => ({
    id: index + 1,
    module,
    presence,
    rows: criteria.map((leaf, at) => rowFromLeaf(leaf, at + 1, timeZone)),
    complete: true,
  }));
export const relatedFromDrafts = (
  drafts: readonly RelatedConditionDraft[],
): RelatedModuleFilter[] =>
  drafts.flatMap(({ module, presence, rows }) =>
    module
      ? [{ module, presence, criteria: rows.map((row): FieldCriterion => leafFromRow(row)) }]
      : [],
  );

function Block({
  parent,
  users,
  draft,
  taken,
  number,
  onChange,
  onRemove,
}: {
  parent: string;
  users: readonly ValueUser[];
  draft: RelatedConditionDraft;
  /** Chosen in the other blocks. */
  taken: ReadonlySet<string>;
  number: number;
  onChange: (draft: RelatedConditionDraft) => void;
  onRemove: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const relation = draft.module ? relatedFilterRelations[draft.module] : undefined;
  const child = relation?.module ?? "";
  const metadata = useModule(child, { enabled: relation !== undefined && !relation.outside });
  const fields = relation?.outside
    ? emailFilterFields
    : (metadata.data?.fields ?? []).filter((field) => field.views.view);
  const change = (patch: Partial<RelatedConditionDraft>) => {
    const next = { ...draft, ...patch };
    onChange({
      ...next,
      complete:
        next.module !== "" &&
        // Until the fields are known nothing can be changed, and what was stored is complete.
        next.rows.every((row) => !fields.length || isRowComplete(row, fields)),
    });
  };
  return (
    <fieldset
      aria-label={t("common.customViews.relatedCondition", { count: number })}
      className="space-y-3 rounded-md border border-border p-3"
    >
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label={t("common.customViews.relatedModule", { count: number })}
          className={controlClass}
          value={draft.module}
          onChange={(event) =>
            onChange({
              ...draft,
              module: event.target.value as RelatedFilterModule,
              rows: [],
              complete: event.target.value !== "",
            })
          }
        >
          <option value="">{t("common.customViews.chooseRelated")}</option>
          {relatedFilterRowsOf(parent).flatMap(({ label, relation: id }) =>
            id &&
            !taken.has(id) &&
            (id === draft.module ||
              moduleAllows(permissions, relatedFilterRelations[id].module, "view"))
              ? [
                  <option key={id} value={id}>
                    {display.getNamedLabel(label)}
                  </option>,
                ]
              : [],
          )}
        </select>
        <select
          aria-label={t("common.customViews.relatedPresence", { count: number })}
          className={controlClass}
          value={draft.presence}
          onChange={(event) =>
            change({ presence: event.target.value === "without" ? "without" : "with" })
          }
        >
          <option value="with">{t("common.customViews.relatedWith")}</option>
          <option value="without">{t("common.customViews.relatedWithout")}</option>
        </select>
        <Button
          variant="ghost"
          aria-label={t("common.customViews.removeRelated", { count: number })}
          onPress={onRemove}
        >
          {t("criteria.remove")}
        </Button>
      </div>
      {draft.rows.map((row, index) => (
        <CriterionRow
          key={row.id}
          module={child}
          fields={fields}
          users={users}
          row={row}
          number={index + 1}
          onChange={(patch) =>
            change({
              rows: draft.rows.map((other) => (other === row ? { ...row, ...patch } : other)),
            })
          }
          onRemove={() => change({ rows: draft.rows.filter((other) => other !== row) })}
        />
      ))}
      {draft.module && draft.rows.length < MAX_RELATED_MODULE_CRITERIA ? (
        <Button
          variant="ghost"
          onPress={() =>
            change({ rows: [...draft.rows, newRow({ join: "and", rows: draft.rows })] })
          }
        >
          {t("criteria.add")}
        </Button>
      ) : null}
    </fieldset>
  );
}

/** Conditions on what belongs to a record, such as its notes and e-mails; all of them hold. */
export function RelatedConditions({
  module,
  users,
  drafts,
  enabled,
  onEnabledChange,
  onChange,
}: {
  module: string;
  users: readonly ValueUser[];
  drafts: readonly RelatedConditionDraft[];
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onChange: (drafts: readonly RelatedConditionDraft[]) => void;
}) {
  const t = useUiTranslations();
  if (!relatedFilterRowsOf(module).some(({ relation }) => relation)) return null;
  return (
    <div className="view-editor-card">
      <div className="flex items-center justify-between">
        <span className="custom-view-section-title">{t("common.customViews.relatedTitle")}</span>
        <Switch
          label={t("common.customViews.relatedTitle")}
          hideLabel
          isSelected={enabled}
          onChange={onEnabledChange}
        />
      </div>
      <p className="text-sm text-text-muted">{t("common.customViews.relatedHint")}</p>
      {(enabled ? drafts : []).map((draft, index) => (
        <Block
          key={draft.id}
          parent={module}
          users={users}
          draft={draft}
          number={index + 1}
          taken={new Set(drafts.flatMap((other) => (other === draft ? [] : [other.module])))}
          onChange={(next) => onChange(drafts.map((other) => (other === draft ? next : other)))}
          onRemove={() => onChange(drafts.filter((other) => other !== draft))}
        />
      ))}
      {enabled && drafts.length < MAX_RELATED_MODULE_FILTERS ? (
        <div>
          <Button
            variant="ghost"
            onPress={() =>
              onChange([
                ...drafts,
                {
                  id: Math.max(0, ...drafts.map(({ id }) => id)) + 1,
                  module: "",
                  presence: "with",
                  rows: [],
                  complete: false,
                },
              ])
            }
          >
            {t("common.customViews.addRelated")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
