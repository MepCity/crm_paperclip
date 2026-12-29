"use client";

import { isAppError } from "@crm/core/errors";
import { isClosed } from "@crm/core/masking/model";
import type { FieldDefinition, SortSpec } from "@crm/core/records";
import { isSortable } from "@crm/core/records/sortable";
import { type QueryClient, QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useRef, useState } from "react";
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
  /** What the rows are in: the choice, or the list's own order where the card tells it. */
  shown: SortSpec | undefined;
  choose: (sort: SortSpec | null) => void;
  /**
   * For the card, with what its list answered: an order that the server refuses falls away, so
   * the list is there with its headings.
   */
  check: (error: unknown) => void;
  /** Why the last choice was not saved; the list has the saved order again. */
  problem: "stale" | "failed" | undefined;
}

/** The saves of one parent module, one after the other, whichever card they come from. */
interface Saves {
  last: Promise<void>;
  /** The revision that a save of this page made out of another one. */
  own: Map<string, string>;
}
const allSaves = new WeakMap<QueryClient, Map<string, Saves>>();
function savesOf(client: QueryClient, parent: string): Saves {
  const byParent = allSaves.get(client) ?? new Map<string, Saves>();
  allSaves.set(client, byParent);
  const saves = byParent.get(parent) ?? { last: Promise.resolve(), own: new Map() };
  byParent.set(parent, saves);
  return saves;
}

/** A choice that the data of the page does not have yet, or that nobody saves. */
interface Choice {
  /** Null takes the saved order away. */
  sort: SortSpec | null;
  /** The saved orders it stands before: the one it was made over and those on their way. */
  over: readonly string[];
  saving: boolean;
}
/** What the server answers to an order by a field that is gone or that the reader may not see. */
const REFUSALS: ReadonlySet<string> = new Set([
  "validation",
  "forbidden",
  "permission_denied",
  "field_forbidden",
]);
const NONE = "";
const keyOf = (sort: SortSpec | null | undefined) => (sort ? `${sort.order} ${sort.field}` : NONE);

/**
 * The order of a related list. Whoever sets up the page changes it for everybody; the choice of
 * others lasts as long as they look at the page, and no longer than the saved order stays the same.
 */
export function useRelatedListSort(
  module: string,
  onChange: () => void,
  /** The order that the list has by itself, for a card whose heading marks it. */
  usual?: SortSpec | null,
): RelatedListOrder {
  const scope = useContext(RelatedListColumnContext);
  const queryClient = useContext(QueryClientContext);
  const records = useOptionalClientRecordService();
  const [choice, setChoice] = useState<Choice>();
  const [problem, setProblem] = useState<RelatedListOrder["problem"]>();
  const [refused, setRefused] = useState<string>();
  const latest = useRef(0);
  const setting = scope?.metadata.relatedListSorts?.[scope.listId];
  const saved = setting?.module === module ? setting : undefined;
  const savedKey = keyOf(saved);
  // Somebody else saved another order since, or the page has this one now.
  const over =
    choice &&
    (!choice.over.includes(savedKey) || (!choice.saving && savedKey === keyOf(choice.sort)));
  if (over) setChoice(undefined);
  const wanted = choice && !over ? choice.sort : saved;
  const current = refused !== undefined && keyOf(wanted) === refused ? undefined : wanted;
  const parentModule = scope?.metadata.apiName;
  const orgSlug = scope?.orgSlug;
  // The page still had an order or a heading of settings that have changed.
  useEffect(() => {
    if (refused === undefined || !queryClient || !orgSlug || !parentModule) return;
    for (const name of new Set([parentModule, module])) {
      records?.invalidate?.(name);
      void queryClient.invalidateQueries({ queryKey: apiKeys.module(orgSlug, name), exact: true });
    }
  }, [refused, queryClient, orgSlug, parentModule, module, records]);

  async function save(sort: SortSpec | null, turn: number, saves: Saves) {
    if (!queryClient || !scope?.metadata.revision || turn !== latest.current) return;
    const parent = scope.metadata.apiName;
    // The page of whoever chose, moved on only by what this page itself saved meanwhile.
    let { revision } = scope.metadata;
    for (let next = saves.own.get(revision); next; next = saves.own.get(revision)) revision = next;
    const result = await sendFieldCommand(scope.orgSlug, parent, "PATCH", "layouts", revision, {
      type: "relatedList.sort",
      listId: scope.listId,
      module,
      sort,
    });
    if (result.ok) {
      saves.own.set(revision, result.revision);
      // The same settings can have the same revision again; the newest leads nowhere further.
      saves.own.delete(result.revision);
    }
    if (result.ok || result.stale) {
      records?.invalidate?.(parent);
      await queryClient.invalidateQueries({
        queryKey: apiKeys.module(scope.orgSlug, parent),
        exact: true,
      });
    }
    if (result.ok) {
      if (turn === latest.current) setChoice((before) => before && { ...before, saving: false });
      return;
    }
    // What was chosen after this one was chosen without knowing what others did: it falls as well.
    if (result.stale) latest.current += 1;
    else if (turn !== latest.current) return;
    setProblem(result.stale ? "stale" : "failed");
    setChoice(undefined);
  }

  const sort = current ? { field: current.field, order: current.order } : undefined;
  return {
    sort,
    shown: sort ?? usual ?? undefined,
    problem,
    check(error) {
      if (current && isAppError(error) && REFUSALS.has(error.code)) setRefused(keyOf(current));
    },
    choose(sort) {
      const turn = ++latest.current;
      const saves =
        scope?.canSave && queryClient
          ? savesOf(queryClient, `${scope.orgSlug} ${scope.metadata.apiName}`)
          : undefined;
      setChoice((before) => ({
        sort,
        over: [...(before?.over ?? []), savedKey, ...(saves ? [keyOf(sort)] : [])],
        saving: Boolean(saves),
      }));
      setProblem(undefined);
      setRefused(undefined);
      onChange();
      if (saves) saves.last = saves.last.then(() => save(sort, turn, saves));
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
  const own = order.shown?.field === field.apiName ? order.shown.order : undefined;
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
            {order.sort?.field === field.apiName ? (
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
  return order.problem ? (
    <p role="alert" className="px-2 py-2 text-sm text-danger">
      {t(order.problem === "stale" ? "serverErrors.messages.recordsChanged" : "common.error")}
    </p>
  ) : null;
}
