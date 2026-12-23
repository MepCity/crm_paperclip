"use client";

import type { FieldDefinition } from "@crm/core/records";
import type { SplitView as SavedSplitView, SplitPart } from "@crm/core/split-views/types";
import { useRouter } from "next/navigation";
import type { ModuleListBoardProps } from "@/components/records/list/module-list-screen";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useModulePermission, useToolPermission } from "@/lib/access";
import { useRecordSummary } from "@/lib/api/client/hooks";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import { useSplitFailureText } from "./split-failure";
import {
  CountedSplitPart,
  NONE_OPTION,
  partCriteria,
  SplitPartTable,
  type SplitPartTableProps,
  type SplitScope,
} from "./split-part";
import { SplitViewDialog } from "./split-view-dialog";
import { splitViewInput, useSplitViews } from "./use-split-views";

export interface SplitViewProps
  extends Omit<ModuleListBoardProps, "selection" | "perPage" | "metadata"> {
  metadata: ModuleListBoardProps["metadata"];
  selection: SplitPartTableProps["selection"];
  /** The columns of the list, offered to a new split view. */
  columns: readonly string[];
}

/** The records of the list in small tables side by side, as a saved split view divides them. */
export function SplitView(props: SplitViewProps) {
  const t = useUiTranslations();
  const module = props.metadata.apiName;
  const { view, loaded, error, select, save } = useSplitViews(module);
  const mayManage = useToolPermission("manageViews");
  if (error)
    return (
      <p role="alert" className="p-6 text-md text-danger">
        {t("records.split.loadFailed")}
      </p>
    );
  if (!loaded) return null;
  // The first split view of a module starts by describing it, as in the reference CRM.
  if (!view)
    return mayManage ? (
      <SplitViewDialog
        module={module}
        fields={props.metadata.fields}
        initialColumns={props.columns}
        onCancel={props.onExit}
        onSave={async (input) => select((await save(input)).id)}
      />
    ) : (
      <p className="p-6 text-md text-text-muted">{t("records.split.noViews")}</p>
    );
  return <SplitParts key={view.id} {...props} view={view} save={save} />;
}

function SplitParts({
  metadata,
  orgSlug,
  ownerNames,
  viewId,
  filters,
  search,
  sort,
  conditions,
  linkField,
  recordHref,
  createHref,
  createLabel,
  selection,
  view,
  save,
}: SplitViewProps & {
  view: SavedSplitView;
  save: ReturnType<typeof useSplitViews>["save"];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const failureText = useSplitFailureText();
  const module = metadata.apiName;
  const mayCreate = useModulePermission(module, "create");
  const field = metadata.fields.find((item) => item.apiName === view.field);
  const counted: Omit<SplitScope, "sort"> = {
    viewId,
    ...(filters ? { filters } : {}),
    ...(search ? { search } : {}),
    ...conditions,
  };
  const scope: SplitScope = { ...counted, ...(sort ? { sort } : {}) };
  // One read counts every part of a field.
  const summary = useRecordSummary(
    module,
    { ...counted, groupBy: field?.apiName ?? "" },
    { enabled: field !== undefined },
  );
  const isEmpty = (value: string | null) => value === null || value === NONE_OPTION;
  const countOf = (value: string | null) =>
    summary.data
      ?.filter((group) => (value === null ? isEmpty(group.value) : group.value === value))
      .reduce((total, group) => total + group.count, 0);
  const titleOf = (part: SplitPart, index: number) =>
    part.name ??
    (field && part.value !== undefined
      ? valueTitle(field, part.value, ownerNames, t("records.split.noValue"))
      : t("records.split.division", { count: index + 1 }));

  function create(value: string | null) {
    if (value === null || !field) return router.push(createHref);
    writeRecordCreatePrefill(orgSlug, { module, fields: { [field.apiName]: value } });
    router.push(`${createHref}?${new URLSearchParams({ [field.apiName]: value })}`);
  }
  async function setColumns(at: number, columns: string[], toAll: boolean) {
    try {
      const parts = view.parts.map((part, index) =>
        toAll || index === at ? { ...part, columns } : part,
      );
      await save({ ...splitViewInput(view), parts }, view);
    } catch (failure) {
      toast({ variant: "danger", title: failureText(failure) });
    }
  }

  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto" data-part="split">
      {view.parts.map((part, index) => {
        const title = titleOf(part, index);
        const criteria = partCriteria(field, part);
        const key = `${index}:${part.value ?? part.name ?? ""}`;
        if (!criteria)
          return (
            <section
              key={key}
              aria-label={title}
              className="min-w-[340px] flex-1 rounded-md border border-panel-border bg-surface p-6 text-sm text-text-muted"
            >
              {t("records.split.concealed")}
            </section>
          );
        const table = {
          module,
          title,
          part,
          criteria,
          scope,
          perPart: view.perPart,
          fields: metadata.fields,
          linkField,
          recordHref,
          ownerNames,
          selection,
          settingsKey: `list.split.${view.id}.${key}`,
          createLabel,
          ...(view.editable
            ? {
                onColumns: (columns: string[], toAll: boolean) => setColumns(index, columns, toAll),
              }
            : {}),
        };
        const { value } = part;
        // Nobody chooses who created a record, and criteria say nothing about a new one.
        return value !== undefined ? (
          <SplitPartTable
            key={key}
            {...table}
            count={countOf(value)}
            {...(mayCreate && field?.views.create && !field.readOnly
              ? { onCreate: () => create(value) }
              : {})}
          />
        ) : (
          <CountedSplitPart key={key} {...table} />
        );
      })}
    </div>
  );
}

function valueTitle(
  field: FieldDefinition,
  value: string | null,
  ownerNames: Readonly<Record<string, string>>,
  empty: string,
): string {
  if (value === null) return empty;
  if (field.dataType === "ownerlookup") return ownerNames[value] ?? value;
  return field.picklist?.find((option) => option.storedValue === value)?.displayValue ?? value;
}
