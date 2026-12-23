"use client";

import type { CanvasBlock, CanvasText } from "@crm/core/canvas/model";
import type { FieldDefinition, ModuleApiName } from "@crm/core/records";
import { useMemo } from "react";
import { english, turkish } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";
import { usePermissions } from "@/lib/access";
import { useModule } from "@/lib/api/client/hooks";
import { useCustomLookups } from "@/lib/made-modules-context";
import { createAccountsRelatedLists } from "@/modules/accounts/accounts-related-lists";
import { createContactsRelatedLists } from "@/modules/contacts/contacts-related-lists";
import { createDealsRelatedLists } from "@/modules/deals/deals-related-lists";
import { hasRecordFeed } from "@/modules/feeds/use-record-feed";
import { createLeadsRelatedLists } from "@/modules/leads/leads-related-lists";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import type { ModuleScreenDefinition, RelatedListDefinition } from "@/modules/types";
import { customListId, linkedListId, listModule } from "./list-modules";

export interface Named {
  id: string;
  label: string;
}
export interface ModuleFacts {
  module: string;
  fields: readonly FieldDefinition[];
  /** Fields by section of the layout; fields outside it come last. */
  /** The sections of the standard page, for the ready-made designs. */
  standard: readonly { title: CanvasText; fields: readonly string[] }[];
  sections: readonly { id: string; label: string; title: CanvasText; fields: readonly string[] }[];
  /** The field that names a record. */
  nameField: string;
  cardFields: readonly string[];
  lists: readonly Named[];
  /** Buttons of the record page. */
  actions: readonly Named[];
  /** What the standard page of this module has besides. */
  blocks: readonly CanvasBlock[];
}

/** Modules whose record page builds its related lists for the record it shows. */
const LISTS: Readonly<Record<string, () => readonly RelatedListDefinition[]>> = {
  Leads: () => createLeadsRelatedLists(),
  Contacts: () => createContactsRelatedLists(),
  Accounts: () => createAccountsRelatedLists(),
  Deals: () => createDealsRelatedLists(),
};
const nothing = () => {};
/** The English label under which commands are looked up for translation. */
const EDIT = "Edit";

function actionsOf(definition: ModuleScreenDefinition): { id: string; label: string }[] {
  const { detail } = definition;
  const found = new Map<string, string>();
  const commands = detail.buildHeaderCommands
    ? detail.buildHeaderCommands(
        { id: "", fields: {} },
        { editHref: "", save: async () => {}, navigate: nothing, confirm: nothing },
      )
    : [...(detail.headerCommands ?? []), { id: "edit", label: EDIT }];
  for (const command of commands) if (!command.laterModule) found.set(command.id, command.label);
  const groups = detail.moreOptions({
    onEdit: nothing,
    onClone: nothing,
    onDelete: nothing,
    onEnrollCadence: nothing,
    ...(definition.merge ? { onFindMergeDuplicates: nothing } : {}),
    onPrintPreview: nothing,
    onExportPdf: nothing,
  });
  for (const { id, label, laterModule } of groups.flatMap((group) => group.items))
    if (!laterModule && !found.has(String(id))) found.set(String(id), label);
  return [...found].map(([id, label]) => ({ id, label }));
}

/** A built-in name in both languages, a typed one as it is. */
export function bothLanguages(space: "sections" | "relatedLists", label: string): CanvasText {
  const names: Readonly<Record<string, string>> = english.metadata[space];
  const own: Readonly<Record<string, string>> = turkish.metadata[space];
  const key = Object.keys(names).find((candidate) => names[candidate] === label);
  return key && own[key] ? { text: label, en: label, tr: own[key] } : { text: label };
}

/** What a design of this module can show; null while it loads. */
export function useModuleFacts(module: string): ModuleFacts | null {
  const query = useModule(module as ModuleApiName);
  const adapter = useMetadataDisplayAdapter();
  const recordLabel = useRecordLabel();
  const permissions = usePermissions();
  const t = useUiTranslations();
  const lookups = useCustomLookups();
  return useMemo(() => {
    const definition = resolveModuleScreenByApiName(module);
    if (!query.data || !definition) return null;
    const metadata = adapter.adaptModule(query.data);
    const { detail } = definition;
    const known = new Set(metadata.fields.map((field) => field.apiName));
    const placed = new Set<string>();
    const sections = query.data.layout.map((section, index) => {
      const fields = section.fields.filter((name) => known.has(name) && !placed.has(name));
      for (const name of fields) placed.add(name);
      return {
        id: String(index),
        label: metadata.layout[index]?.label ?? section.label,
        title: bothLanguages("sections", section.label),
        fields,
      };
    });
    const blank = { id: "", fields: Object.fromEntries([...known].map((name) => [name, null])) };
    const standard = detail.sections(query.data, blank).flatMap((section) => {
      // Left and right in turn, so that two columns look like the standard page.
      const right = section.fields.filter((entry) => entry.column === "right");
      const left = section.fields.filter((entry) => entry.column !== "right");
      const fields = Array.from({ length: Math.max(left.length, right.length) })
        .flatMap((_, index) => [left[index], right[index]])
        .filter((entry) => entry !== undefined)
        .filter((entry) => entry.field.dataType !== "profileimage")
        .map((entry) => entry.field.apiName)
        .filter((name) => known.has(name));
      return fields.length ? [{ title: bothLanguages("sections", section.title), fields }] : [];
    });
    const rest = metadata.fields
      .map((field) => field.apiName)
      .filter((name) => !placed.has(name) && name !== "Tag");
    const lists = (LISTS[module]?.() ?? detail.relatedLists ?? []).flatMap((list) => {
      const related = list.linkedModule ?? listModule(list.id);
      return related && permissions?.modules[related]?.view === false
        ? []
        : [{ id: list.id, label: recordLabel(adapter.getRelatedListTitle(list.id, list.title)) }];
    });
    for (const { module: holder, field, label, targets } of lookups)
      if (targets.includes(module))
        lists.push({
          id: customListId(holder, field),
          label: `${adapter.getModulePlural(holder)} (${label})`,
        });
    for (const { module: holder, field, label } of query.data.linkedLists ?? [])
      lists.push({ id: linkedListId(holder, field), label });
    const blocks: CanvasBlock[] = [
      "title",
      ...(detail.statusRibbon ? (["status"] as const) : []),
      "card",
      ...(known.has("Tag") ? (["tags"] as const) : []),
      "timeline",
      ...(hasRecordFeed(module as ModuleApiName) ? (["feeds"] as const) : []),
      "scores",
      ...(LINES.has(module) ? (["lines"] as const) : []),
    ];
    return {
      module,
      fields: metadata.fields,
      sections: [
        ...sections.filter((section) => section.fields.length),
        ...(rest.length
          ? [
              {
                id: "other",
                label: t("canvas.editor.otherFields"),
                title: { text: "", ...OTHER },
                fields: rest,
              },
            ]
          : []),
      ],
      standard,
      nameField: definition.list.linkField,
      cardFields: query.data.businessCardFields.filter((name) => known.has(name)),
      lists,
      actions: actionsOf(definition).map(({ id, label }) => ({ id, label: recordLabel(label) })),
      blocks,
    };
  }, [adapter, lookups, module, permissions, query.data, recordLabel, t]);
}

const OTHER = { en: english.canvas.editor.otherFields, tr: turkish.canvas.editor.otherFields };
const LINES = new Set(["Quotes", "Sales_Orders", "Purchase_Orders", "Invoices", "Price_Books"]);
