"use client";

import { isClosed } from "@crm/core/masking/model";
import type { FieldDefinition, ModuleMetadata, SortSpec } from "@crm/core/records";
import { isSortable } from "@crm/core/records/sortable";
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { usePrintContent } from "@/lib/records/print-content";
import { sendFieldCommand } from "@/modules/settings-modules/fields-api";
import { RelatedListColumnContext } from "./related-list-columns";

export interface RelatedListOrder {
  /** Undefined for the order that the list has by itself. */
  sort: SortSpec | undefined;
  choose: (sort: SortSpec | null) => void;
  /** The last choice could not be saved, and the list has the saved order again. */
  failed: boolean;
}

/**
 * The order of a related list. Whoever sets up the page changes it for everybody; the choice of
 * others lasts as long as they look at the page.
 */
export function useRelatedListSort(module: string, onChange: () => void): RelatedListOrder {
  const scope = useContext(RelatedListColumnContext);
  const queryClient = useContext(QueryClientContext);
  const records = useOptionalClientRecordService();
  // Null takes the saved order away; undefined leaves it.
  const [chosen, setChosen] = useState<SortSpec | null>();
  const [failed, setFailed] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(0);
  const saved = scope?.module === module ? scope.metadata.relatedListSorts?.[scope.listId] : null;
  const current = chosen === undefined ? saved : chosen;

  async function save(sort: SortSpec | null, turn: number) {
    if (!queryClient || !scope?.metadata.revision || turn !== latest.current) return;
    const parent = scope.metadata.apiName;
    const queryKey = apiKeys.module(scope.orgSlug, parent);
    let { revision } = scope.metadata;
    for (let attempt = 1; ; attempt += 1) {
      revision =
        queryClient.getQueryData<ModuleMetadata & { revision?: string }>(queryKey)?.revision ??
        revision;
      const result = await sendFieldCommand(scope.orgSlug, parent, "PATCH", "layouts", revision, {
        type: "relatedList.sort",
        listId: scope.listId,
        module,
        sort,
      });
      if (result.ok || result.stale) {
        records?.invalidate?.(parent);
        await queryClient.invalidateQueries({ queryKey, exact: true });
      }
      // Another change of the page does not touch the order: once more with what is there now.
      if (!result.ok && result.stale && attempt === 1) continue;
      if (turn === latest.current) {
        // A saved choice stays, so that the list never falls back while the page takes it over.
        setFailed(!result.ok);
        if (!result.ok) setChosen(undefined);
      }
      return;
    }
  }

  return {
    sort: current ? { field: current.field, order: current.order } : undefined,
    failed,
    choose(sort) {
      const turn = ++latest.current;
      setChosen(sort);
      setFailed(false);
      onChange();
      if (scope?.canSave && scope.module === module)
        queue.current = queue.current.then(() => save(sort, turn));
    },
  };
}

/** The heading of a column with its menu; a `*` marks the column that the list is sorted by. */
export function RelatedColumnHeader({
  field,
  label,
  order,
  sortable = true,
  className = "px-2 py-2 font-semibold",
}: {
  field: FieldDefinition;
  label: string;
  order: RelatedListOrder;
  /** False for a column that stands for no field of the listed module. */
  sortable?: boolean;
  className?: string;
}) {
  const t = useUiTranslations();
  const printing = usePrintContent();
  if (printing || !sortable || !isSortable(field) || isClosed(field))
    return <th className={className}>{label}</th>;
  const own = order.sort?.field === field.apiName ? order.sort.order : undefined;
  const name = t("records.picker.columnOptions", { column: label });
  return (
    <th
      className={className}
      aria-label={label}
      aria-sort={own ? (own === "asc" ? "ascending" : "descending") : undefined}
    >
      <span className="inline-flex items-center gap-1">
        <span className="wrap-normal">
          {label}
          {own ? <span aria-hidden="true">*</span> : null}
        </span>
        <MenuTrigger>
          <Button
            aria-label={name}
            variant="icon"
            size="compact"
            data-part="column-options"
            className="h-(--size-menu-icon) w-(--size-menu-icon) shrink-0"
          >
            <Icons.columnMenu
              aria-hidden="true"
              className="h-(--size-menu-icon) w-(--size-menu-icon)"
            />
          </Button>
          <Menu
            aria-label={name}
            width="columnOptions"
            appearance="measured"
            placement="bottom start"
            onAction={(key) =>
              order.choose(
                key === "none"
                  ? null
                  : { field: field.apiName, order: key === "desc" ? "desc" : "asc" },
              )
            }
          >
            {own === "asc" ? null : (
              <MenuItem id="asc" appearance="measured" textValue={t("recordUi.list.asc")}>
                <Icons.columnSortAsc aria-hidden="true" className={menuIcon} />
                {t("recordUi.list.asc")}
              </MenuItem>
            )}
            {own === "desc" ? null : (
              <MenuItem id="desc" appearance="measured" textValue={t("recordUi.list.desc")}>
                <Icons.columnSortDesc aria-hidden="true" className={menuIcon} />
                {t("recordUi.list.desc")}
              </MenuItem>
            )}
            {own ? (
              <MenuItem id="none" appearance="measured" textValue={t("records.list.clearSort")}>
                <Icons.close aria-hidden="true" className={menuIcon} />
                {t("records.list.clearSort")}
              </MenuItem>
            ) : null}
          </Menu>
        </MenuTrigger>
      </span>
    </th>
  );
}

const menuIcon = "shrink-0 text-menu-icon h-(--size-menu-icon) w-(--size-menu-icon)";

export function RelatedSortProblem({ order }: { order: RelatedListOrder }) {
  const t = useUiTranslations();
  return order.failed ? (
    <p role="alert" className="px-2 py-2 text-sm text-danger">
      {t("common.error")}
    </p>
  ) : null;
}
