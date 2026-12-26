"use client";

import { searchKey } from "@crm/core/text";
import { useMemo } from "react";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { Connection, DataModel, Entity, ModelField } from "./model";

/** The words the page shows for the parts of a model, in the language of the reader. */
export function useModelNames(model: DataModel) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const copy = useSettingsLabel();
  return useMemo(() => {
    const byId = new Map(model.entities.map((entity) => [entity.id, entity]));
    // Looking a name up goes through the whole catalog, and a drawing asks for thousands.
    const known = new Map<string, string>();
    const once = (key: string, make: () => string) => {
      const before = known.get(key);
      if (before !== undefined) return before;
      const name = make();
      known.set(key, name);
      return name;
    };
    const moduleName = (module: string) =>
      once(module, () =>
        module === "Attachments" || module === "DealHistory"
          ? t(`dataModel.modules.${module}`)
          : display.getModulePlural(module),
      );
    const field = (module: string, item: ModelField) =>
      once(`${module}:${item.custom ? "+" : ""}${item.label}:${item.apiName}`, () => {
        const label = display.getFieldLabel(module, item);
        return item.custom ? label : copy(label);
      });
    const entity = (id: string) => {
      const found = byId.get(id);
      if (!found) return id;
      return found.field
        ? `${moduleName(found.module)}: ${field(found.module, found.field)}`
        : (found.label ?? moduleName(found.module));
    };
    return {
      entity,
      entityOf: (id: string) => byId.get(id),
      field: (of: Entity, item: ModelField) => field(of.module, item),
      type: (item: ModelField) => copy(item.type),
      kind: ({ kind }: Entity) => t(`dataModel.kindOne.${kind}`),
      connection: ({ kind }: Connection) => t(`dataModel.connection.${kind}`),
      /** The field behind a connection, or what the connection is. */
      through: (connection: Connection) => {
        const from = byId.get(connection.from);
        return connection.field && from && connection.kind !== "subform"
          ? field(from.module, connection.field)
          : t(`dataModel.connection.${connection.kind}`);
      },
      list: (list: Connection["lists"][number]) => display.getRelatedListTitle(list.id, list.title),
      explain: (connection: Connection) =>
        t(`dataModel.explain.${connection.kind}` as MessageKey, {
          from: entity(connection.from),
          to: entity(connection.to),
        }),
    };
  }, [copy, display, model, t]);
}
export type ModelNames = ReturnType<typeof useModelNames>;

export interface Found {
  entity: Entity;
  /** The field that matches, when the name of the entity does not. */
  field: ModelField | null;
}
/** Entities whose name, API name or a field of theirs holds the text. */
export function search(model: DataModel, names: ModelNames, text: string): Found[] {
  const wanted = searchKey(text.trim());
  if (!wanted) return model.entities.map((entity) => ({ entity, field: null }));
  const has = (...texts: string[]) => texts.some((value) => searchKey(value).includes(wanted));
  const byName: Found[] = [];
  const byField: Found[] = [];
  for (const entity of model.entities) {
    if (has(names.entity(entity.id), entity.apiName)) byName.push({ entity, field: null });
    else {
      const field = entity.fields.find((item) => has(names.field(entity, item), item.apiName));
      if (field) byField.push({ entity, field });
    }
  }
  return [...byName, ...byField];
}
