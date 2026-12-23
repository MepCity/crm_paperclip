"use client";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { ConnectionList } from "./details";
import type { DataModel, Entity, ModelField } from "./model";
import type { ModelNames } from "./names";

/** The same model without a drawing. */
export function ModelList({
  model,
  names,
  fieldsOf,
  developer,
  orgSlug,
  onPickEntity,
  onPickConnection,
}: {
  model: DataModel;
  names: ModelNames;
  fieldsOf: (entity: Entity) => readonly ModelField[];
  developer: boolean;
  orgSlug: string;
  onPickEntity: (id: string) => void;
  onPickConnection: (id: string) => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="min-w-0 grow [&_td]:align-top">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("dataModel.table.name")}</TableHead>
            <TableHead>{t("dataModel.table.fields")}</TableHead>
            <TableHead>{t("dataModel.table.connections")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={3} emptyMessage={t("dataModel.empty")}>
          {model.entities.map((entity) => {
            const fields = fieldsOf(entity);
            return (
              <TableRow key={entity.id}>
                <TableCell>
                  <button
                    type="button"
                    className="text-left font-semibold text-accent-blue hover:underline"
                    onClick={() => onPickEntity(entity.id)}
                  >
                    {names.entity(entity.id)}
                  </button>
                  <span className="block text-sm text-text-muted">
                    {names.kind(entity)}
                    {entity.hidden ? ` (${t("dataModel.hidden")})` : ""}
                  </span>
                  <span className="block font-mono text-xs text-text-muted">{entity.apiName}</span>
                </TableCell>
                <TableCell>
                  <span className="text-sm text-text-muted">
                    {t("dataModel.pick.count", { shown: fields.length, all: entity.fields.length })}
                  </span>
                  <ul className="text-sm">
                    {fields.map((field) => (
                      <li key={field.apiName}>
                        <span className={developer ? "font-mono" : undefined}>
                          {developer ? field.apiName : names.field(entity, field)}
                        </span>{" "}
                        <span className="text-text-muted">({names.type(field)})</span>
                      </li>
                    ))}
                  </ul>
                </TableCell>
                <TableCell>
                  <ConnectionList
                    {...{ orgSlug, model, names, onPickEntity, onPickConnection }}
                    connections={model.connections.filter(
                      ({ from, to }) => from === entity.id || to === entity.id,
                    )}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
