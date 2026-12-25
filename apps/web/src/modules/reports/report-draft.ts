"use client";

import type {
  ReportAggregate,
  ReportDateUnit,
  ReportInput,
  ReportLevel,
  ReportRelation,
  ReportSort,
} from "@crm/core/definitions";
import {
  categoryField,
  categoryPath,
  type ReportCategory,
} from "@crm/core/definitions/report-categories";
import { isReportDate, reportCategoryKind } from "@crm/core/definitions/report-fields";
import {
  criteriaFields,
  MAX_CHILD_RELATIONS,
  MAX_PARENT_RELATIONS,
  MAX_RELATION_DEPTH,
  MAX_REPORT_RELATIONS,
  type ReportRelationOption,
  recordCountModule,
  relatedField,
  relationDepth,
  relationFields,
  relationKey,
  splitPath,
} from "@crm/core/definitions/report-relations";
import type { FieldDefinition } from "@crm/core/records";
import { compareText } from "@crm/core/text";
import { useEffect, useMemo, useState } from "react";
import {
  type CriteriaDraft,
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  holdsInstant,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { useFormat } from "@/lib/format-context";
import { useOffered } from "@/lib/made-modules-context";
import type { ReportRelationInfo } from "./port";
import { relationLabel } from "./present";
import type { ReportBuilderActions } from "./report-actions";

/** Error code when no answer arrived. */
export const FAILED = "unavailable";

export interface ReportDraft {
  name: string;
  description: string;
  folder: string;
  columns: readonly string[];
  /** Null: stored conditions are nested and stay as they are. */
  criteria: CriteriaDraft | null;
  quickViewId: string;
  grouping: readonly ReportLevel[];
  aggregates: readonly ReportAggregate[];
  sort: ReportSort | null;
  related: readonly ReportRelation[];
  categories: readonly ReportCategory[];
}
/** The fields of one module, as the panels of the builder group them. */
export interface FieldSource {
  /** Empty for the report's own module. */
  key: string;
  label: string;
  module: string;
  type?: ReportRelation["type"];
  fields: readonly FieldDefinition[];
}

export const levelOn = (
  field: FieldDefinition,
  axis: "row" | "column",
  unit?: ReportDateUnit,
): ReportLevel => ({
  field: field.apiName,
  direction: "asc",
  ...(isReportDate(field) ? { unit: unit ?? "day" } : {}),
  ...(axis === "column" ? { axis } : {}),
});

/** What the builder knows and changes, without how it looks. */
export function useReportDraft(
  module: string,
  actions: ReportBuilderActions,
  initial: ReportInput | undefined,
  joinedPart = false,
) {
  const display = useMetadataDisplayAdapter();
  const t = useUiTranslations();
  const { timeZone } = useFormat();
  const offered = useOffered();
  const [recordNameField, setRecordNameField] = useState("id");
  const [ownFields, setOwnFields] = useState<readonly FieldDefinition[]>([]);
  const [options, setOptions] = useState<Record<string, readonly ReportRelationOption[]>>({});
  const [views, setViews] = useState<readonly { id: string; label: string }[]>([]);
  /** Fields of the related modules, by module. */
  const [moduleFields, setModuleFields] = useState<Record<string, readonly FieldDefinition[]>>({});
  const [users, setUsers] = useState<readonly ValueUser[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);
  const [draft, setDraft] = useState<ReportDraft>(() => ({
    name: initial?.name ?? "",
    description: initial?.description ?? "",
    folder: initial?.folder ?? "",
    columns: initial?.columns ?? [],
    criteria: draftFromCriteria(initial?.criteria ?? null, timeZone),
    quickViewId: initial?.quickViewId ?? "",
    grouping: initial?.grouping ?? [],
    aggregates: initial?.aggregates ?? [],
    sort: initial?.sort ?? null,
    related: initial?.related ?? [],
    categories: initial?.categories ?? [],
  }));
  const [changed, setChanged] = useState(false);
  const stored = initial?.criteria ?? null;
  const [asOpened] = useState(draft.criteria);
  /** Untouched conditions go back as they came, also those the editor would write differently. */
  const keepsCriteria =
    draft.criteria === null || (draft.criteria === asOpened && !holdsInstant(stored));

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload explicitly retries the same read.
  useEffect(() => {
    let active = true;
    setStatus("loading");
    setError(null);
    const joined = [...new Set((initial?.related ?? []).map((relation) => relation.module))];
    const failed = (code: string) => {
      setError(code);
      setStatus("error");
    };
    Promise.all([module, ...joined].map((name) => actions.fields(name)))
      .then((results) => {
        if (!active) return;
        const wrong = results.find(
          (result, index) =>
            !result.ok && (!joinedPart || index === 0 || result.error.code !== "forbidden"),
        );
        if (wrong && !wrong.ok) return failed(wrong.error.code);
        const [own, ...others] = results.map((result) => (result.ok ? result.value : undefined));
        if (!own) return failed(FAILED);
        setOwnFields(own.fields);
        setRecordNameField(own.recordNameField ?? "id");
        setOptions(
          Object.fromEntries(
            [module, ...joined].map((name, index) => [
              name,
              index === 0 ? own.relations : (others[index - 1]?.relations ?? []),
            ]),
          ),
        );
        setViews(
          own.views.map((view) => ({
            id: view.id,
            label: builtInViewLabel(view, own.pluralLabel, display.getModulePlural(module), t),
          })),
        );
        setUsers(own.users);
        setModuleFields(
          Object.fromEntries(joined.map((name, index) => [name, others[index]?.fields ?? []])),
        );
        if (!initial)
          setDraft((current) =>
            current.columns.length ? current : { ...current, columns: own.columns },
          );
        setStatus("ready");
      })
      .catch(() => active && failed(FAILED));
    return () => {
      active = false;
    };
  }, [actions, module, reload, joinedPart]);

  function update(patch: Partial<ReportDraft>) {
    setError(null);
    setChanged(true);
    setDraft((current) => ({ ...current, ...patch }));
  }
  const relationInfos = useMemo(
    () =>
      draft.related.map((relation): ReportRelationInfo => {
        const key = relationKey(relation);
        const { from, type, module: related, link } = relation;
        const source = draft.related.find((item) => relationKey(item) === from)?.module ?? module;
        const option = options[source]?.find(
          (item) => item.type === type && item.module === related && item.link === link,
        );
        return { key, type, module: related, from, linkField: option?.linkField ?? null };
      }),
    [draft.related, module, options],
  );
  const infoOf = (relation: ReportRelation) =>
    relationInfos.find(({ key }) => key === relationKey(relation)) as ReportRelationInfo;
  const nameOf = (relation: ReportRelation) =>
    relationLabel(infoOf(relation), relationInfos, module, display);
  const sources = useMemo((): readonly FieldSource[] => {
    const sorted = (list: readonly FieldDefinition[]) =>
      [...list].sort((a, b) =>
        compareText(display.getFieldLabel(module, a), display.getFieldLabel(module, b)),
      );
    return [
      { key: "", module, label: display.getModulePlural(module), fields: sorted(ownFields) },
      ...relationInfos.map((relation) => {
        const label = relationLabel(relation, relationInfos, module, display);
        const link = relation.linkField?.apiName ?? "";
        const known = relation.type === "subform" ? ownFields : moduleFields[relation.module];
        return {
          key: relation.key,
          module: relation.module,
          type: relation.type,
          label,
          fields: sorted(
            relationFields({ type: relation.type, link }, known ?? []).map((field) => ({
              ...relatedField(relation.key, field),
              label: `${display.getFieldLabel(relation.module, field)} (${label})`,
              // Already in the person's language.
              custom: true,
            })),
          ),
        };
      }),
    ];
  }, [ownFields, relationInfos, moduleFields, module, display]);
  /** The report's own fields, then those of the related modules under their paths and full names. */
  const fields = useMemo(() => sources.flatMap((source) => source.fields), [sources]);
  const categoryFields = draft.categories.flatMap((category) => {
    const source = fields.find(({ apiName }) => apiName === category.source);
    return source && reportCategoryKind(source) === category.kind
      ? [categoryField(category, source)]
      : [];
  });
  const categoryOptions = (source: FieldDefinition) => {
    const { field, relation } = splitPath(source.apiName);
    const owner = sources.find(({ key }) => key === (relation ?? ""))?.module ?? module;
    return (source.picklist ?? []).map((option) => ({
      id: option.storedValue,
      label: display.getPicklistOptionLabel(owner, field, option, source.globalSet),
    }));
  };
  const moduleLabel = (name: string) => display.getModulePlural(name);
  const labelOf = (field: FieldDefinition) => display.getFieldLabel(module, field);
  const label = (name: string) => {
    const counted = recordCountModule(name);
    if (counted) return moduleLabel(counted);
    const field =
      fields.find((item) => item.apiName === name) ??
      categoryFields.find((item) => item.apiName === name);
    return field ? labelOf(field) : name;
  };

  async function addRelation(option: ReportRelationOption): Promise<boolean> {
    if (adding) return false;
    setAdding(true);
    setError(null);
    try {
      if (option.type !== "subform" && !moduleFields[option.module]) {
        const result = await actions.fields(option.module);
        if (!result.ok) {
          setError(result.error.code);
          return false;
        }
        setModuleFields((known) => ({ ...known, [option.module]: result.value.fields }));
        setOptions((known) => ({ ...known, [option.module]: result.value.relations }));
      }
      const { type, module: related, link, from } = option;
      update({
        related: [
          ...draft.related,
          { type, module: related, link, include: "all", ...(from ? { from } : {}) },
        ],
      });
      return true;
    } catch {
      setError(FAILED);
      return false;
    } finally {
      setAdding(false);
    }
  }
  /** Everything that names a field of the module goes with it. */
  function removeRelation(relation: ReportRelation) {
    const key = relationKey(relation);
    const removed = (path: string | null) => path === key || path?.startsWith(`${key}/`);
    const gone = draft.related.filter((item) => removed(relationKey(item)));
    const related = draft.related.filter((item) => !removed(relationKey(item)));
    const dropped = new Set(
      draft.categories
        .filter(({ source }) => removed(splitPath(source).relation))
        .map(categoryPath),
    );
    const stays = (path: string) => {
      const counted = recordCountModule(path);
      if (counted && counted !== module && gone.some((item) => item.module === counted))
        return related.some((item) => item.module === counted);
      return !dropped.has(path) && !removed(splitPath(path).relation);
    };
    const kept = draft.criteria;
    update({
      related,
      categories: draft.categories.filter((item) => !dropped.has(categoryPath(item))),
      columns: draft.columns.filter(stays),
      grouping: draft.grouping.filter((group) => stays(group.field)),
      aggregates: draft.aggregates.filter((item) => stays(item.field)),
      sort: draft.sort && stays(draft.sort.field) ? draft.sort : null,
      criteria: kept
        ? { ...kept, rows: kept.rows.filter((row) => stays(row.field)) }
        : criteriaFields(stored).every(stays)
          ? null
          : EMPTY_CRITERIA,
    });
  }
  const setInclude = (relation: ReportRelation, include: ReportRelation["include"]) =>
    update({
      related: draft.related.map((item) => (item === relation ? { ...item, include } : item)),
    });
  const optionLabel = (option: ReportRelationOption, source: string) => {
    if (option.type === "subform") return display.getFieldLabel(module, option.linkField);
    const owner = option.type === "parent" ? source : option.module;
    return `${display.getModulePlural(option.module)} (${display.getFieldLabel(owner, option.linkField)})`;
  };
  /** The relations of one side that can still be added; none when the side is full. */
  const freeOptions = (side: "parent" | "child", anchor?: ReportRelation) => {
    if (draft.related.length >= MAX_REPORT_RELATIONS) return [];
    const from = anchor && relationKey(anchor);
    if (
      anchor &&
      (anchor.type !== "child" || relationDepth(relationKey(anchor)) >= MAX_RELATION_DEPTH)
    )
      return [];
    const source = anchor?.module ?? module;
    const onSide = ({ type }: { type: ReportRelation["type"] }) =>
      (type === "parent") === (side === "parent");
    const limit = side === "parent" ? MAX_PARENT_RELATIONS : MAX_CHILD_RELATIONS;
    if (draft.related.filter((item) => item.from === from && onSide(item)).length >= limit)
      return [];
    const taken = new Set(draft.related.map(relationKey));
    return (options[source] ?? [])
      .filter((option) => !anchor || option.type !== "subform")
      .map((option) => (from ? { ...option, from } : option))
      .filter(
        (option) => onSide(option) && offered(option.module) && !taken.has(relationKey(option)),
      )
      .map((option) => ({ option, key: relationKey(option), label: optionLabel(option, source) }))
      .sort((a, b) => compareText(a.label, b.label));
  };
  const input: ReportInput = {
    module,
    name: draft.name.trim(),
    description: draft.description,
    folder: draft.folder.trim(),
    columns: draft.columns,
    criteria: keepsCriteria || !draft.criteria ? stored : criteriaFromDraft(draft.criteria),
    ...(draft.quickViewId ? { quickViewId: draft.quickViewId } : {}),
    grouping: draft.grouping,
    aggregates: draft.aggregates,
    sort: draft.sort,
    ...(draft.related.length ? { related: draft.related } : {}),
    ...(draft.categories.length ? { categories: draft.categories } : {}),
  };
  return {
    module,
    draft,
    update,
    changed,
    input,
    status,
    error,
    retry: () => setReload((count) => count + 1),
    sources,
    recordNameField,
    fields,
    categoryFields,
    categoryOptions,
    moduleLabel,
    users,
    views,
    labelOf,
    label,
    nameOf,
    adding,
    addRelation,
    removeRelation,
    setInclude,
    freeOptions,
    complete:
      status === "ready" &&
      draft.columns.length > 0 &&
      (keepsCriteria || !draft.criteria || isDraftComplete(draft.criteria, fields)),
  };
}
export type ReportDraftState = ReturnType<typeof useReportDraft>;
