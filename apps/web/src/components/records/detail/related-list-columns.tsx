"use client";

import type { FieldDefinition, ModuleMetadata } from "@crm/core/records";
import { RELATED_LIST_COLUMN_LIMIT } from "@crm/core/records/related-list-ids";
import { searchKey } from "@crm/core/text";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { TextField } from "@/components/ui/text-field";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { moduleEntry } from "@/modules/directory";
import { sendFieldCommand } from "@/modules/settings-modules/fields-api";

/** The card that a table stands in. The table itself knows which module it lists. */
interface ColumnScope {
  orgSlug: string;
  metadata: ModuleMetadata & { revision?: string };
  listId: string;
  anchor: HTMLElement | null;
  canSave: boolean;
}

export const RelatedListColumnContext = createContext<ColumnScope | null>(null);

export function lookupRelatedColumns(
  nameField: string,
  defaultView: readonly string[],
  lookupField: string,
  active: ReadonlyMap<string, FieldDefinition>,
): readonly string[] {
  const extras = [...new Set(defaultView)].filter(
    (name) =>
      name !== nameField && name !== lookupField && name !== "Modified_Time" && active.has(name),
  );
  return extras.length ? [nameField, ...extras.slice(0, 4)] : [nameField, "Owner", "Modified_Time"];
}

/** Reuses the table's metadata, which is already filtered to what the reader may see. */
export function useRelatedListColumns(
  metadata: ModuleMetadata | undefined,
  defaults: readonly string[],
  lookup?: { field: string; defaultView: readonly string[] | undefined },
  ready = true,
) {
  const scope = useContext(RelatedListColumnContext);
  const t = useUiTranslations();
  const module = metadata?.apiName ?? "";
  const nameField = moduleEntry(module)?.list.linkField;
  const fields = metadata?.fields;
  const active = useMemo(() => new Map(fields?.map((field) => [field.apiName, field])), [fields]);
  const saved = scope?.metadata.relatedListColumns?.[scope.listId];
  const byName = (names: readonly string[]) => names.flatMap((name) => active.get(name) ?? []);
  const chosen = saved?.module === module ? byName(saved.fields) : [];
  const readable = chosen.length
    ? chosen
    : byName(
        nameField && lookup
          ? lookupRelatedColumns(nameField, lookup.defaultView ?? [], lookup.field, active)
          : defaults,
      );
  const linkById = !!metadata && readable.length === 0;
  const columns: readonly FieldDefinition[] = linkById
    ? [
        {
          apiName: "id",
          label: t("records.utilities.name"),
          dataType: "text",
          required: false,
          readOnly: true,
          unique: false,
          massUpdate: false,
          views: { view: true, create: false, edit: false, quickCreate: false },
        },
      ]
    : readable;
  const revision = scope?.metadata.revision;
  const control =
    ready && scope?.canSave && revision && nameField && active.has(nameField) ? (
      <RelatedListColumnChooser
        scope={scope}
        module={module}
        revision={revision}
        nameField={nameField}
        fields={active}
        current={readable}
      />
    ) : null;
  return {
    columns,
    linkById,
    control,
    controlSpace: scope?.canSave ?? false,
    withColumnControl: (body: ReactNode) => (
      <>
        {scope?.anchor && scope.canSave
          ? // Something keeps the place until the fields are there; an empty anchor takes none.
            createPortal(control ?? <span />, scope.anchor)
          : null}
        {body}
      </>
    ),
  };
}

function RelatedListColumnChooser({
  scope,
  module,
  revision,
  nameField,
  fields,
  current,
}: {
  scope: ColumnScope;
  module: string;
  revision: string;
  nameField: string;
  fields: ReadonlyMap<string, FieldDefinition>;
  current: readonly FieldDefinition[];
}) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const label = t("recordUi.relatedList.columnChooser");
  return (
    <PopoverTrigger isOpen={open} onOpenChange={setOpen}>
      <TooltipTrigger>
        <Button variant="icon" size="listIcon" aria-label={label}>
          <Icons.tablePlus aria-hidden className="size-4" />
        </Button>
        {open ? null : <Tooltip>{label}</Tooltip>}
      </TooltipTrigger>
      {open ? (
        <Popover
          title={t("recordUi.relatedList.columnTitle")}
          hideTitle
          placement="bottom end"
          className="w-(--size-related-list-column-popover) overflow-hidden"
          contentClassName="flex max-h-[inherit] flex-col gap-3"
        >
          <ColumnDraft
            scope={scope}
            module={module}
            revision={revision}
            nameField={nameField}
            fields={fields}
            current={current}
            onClose={() => setOpen(false)}
          />
        </Popover>
      ) : null}
    </PopoverTrigger>
  );
}

function ColumnDraft({
  scope,
  module,
  revision,
  nameField,
  fields,
  current,
  onClose,
}: {
  scope: ColumnScope;
  module: string;
  revision: string;
  nameField: string;
  fields: ReadonlyMap<string, FieldDefinition>;
  current: readonly FieldDefinition[];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const queryClient = useQueryClient();
  const records = useOptionalClientRecordService();
  const [expectedRevision] = useState(revision);
  const [initial] = useState(() => [
    ...new Set([nameField, ...current.map(({ apiName }) => apiName)]),
  ]);
  const [selected, setSelected] = useState(initial);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [rejectedRevision, setRejectedRevision] = useState(false);
  const stale = rejectedRevision || expectedRevision !== revision;
  const changed =
    selected.length !== current.length ||
    selected.some((field, index) => field !== current[index]?.apiName);
  const adapter = useMetadataDisplayAdapter();
  const options = useMemo(
    () =>
      [...new Set([...initial, ...fields.keys()])].flatMap((id) => {
        const field = fields.get(id);
        if (!field) return [];
        const label = adapter.getFieldLabel(module, field);
        return [{ id, label, searchLabel: searchKey(label) }];
      }),
    [adapter, fields, initial, module],
  );
  const wanted = searchKey(search.trim());
  const shown = options.filter((field) => field.searchLabel.includes(wanted));
  const searchLabel = t("common.actions.search");

  async function save() {
    const parent = scope.metadata.apiName;
    setBusy(true);
    setProblem(undefined);
    const result = await sendFieldCommand(
      scope.orgSlug,
      parent,
      "PATCH",
      "layouts",
      expectedRevision,
      {
        type: "relatedList.columns",
        listId: scope.listId,
        module,
        fields: selected,
      },
    );
    if (result.ok || result.stale) {
      records?.invalidate?.(parent);
      await queryClient.invalidateQueries({
        queryKey: apiKeys.module(scope.orgSlug, parent),
        exact: true,
      });
    }
    setBusy(false);
    if (result.ok) onClose();
    else if (result.stale) setRejectedRevision(true);
    else setProblem(t("common.error"));
  }

  return (
    <>
      <TextField
        label={searchLabel}
        placeholder={searchLabel}
        hideLabel
        autoFocus
        variant="filter-search"
        size="fill"
        value={search}
        onChange={setSearch}
      />
      <ul className="min-h-0 max-h-(--size-related-list-column-options) space-y-2 overflow-y-auto px-1 py-1">
        {shown.map(({ id, label }) => {
          const checked = selected.includes(id);
          return (
            <li
              key={id}
              className={
                id === nameField
                  ? "flex items-start gap-1 [&>div]:w-auto [&_label[data-disabled]]:opacity-100"
                  : undefined
              }
            >
              <Checkbox
                label={label}
                align="first-line"
                labelClassName="break-words"
                isSelected={checked}
                isDisabled={
                  busy ||
                  id === nameField ||
                  (!checked && selected.length >= RELATED_LIST_COLUMN_LIMIT)
                }
                onChange={(next) =>
                  setSelected((before) =>
                    next ? [...before, id] : before.filter((field) => field !== id),
                  )
                }
              />
              {id === nameField ? (
                <span aria-hidden="true" className="text-danger">
                  *
                </span>
              ) : null}
            </li>
          );
        })}
        {shown.length === 0 ? (
          <li className="text-sm text-text-muted">{t("recordTools.page.cardNoField")}</li>
        ) : null}
      </ul>
      {stale || problem ? (
        <p role="alert" className="text-sm text-danger">
          {stale ? t("recordUi.relatedList.columnsStale") : problem}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          isDisabled={busy || stale || !changed || selected.length > RELATED_LIST_COLUMN_LIMIT}
          onPress={() => void save()}
        >
          {t("common.actions.save")}
        </Button>
        <Button size="sm" variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
      </div>
    </>
  );
}
