"use client";

import { formatDateTime } from "@crm/core/format";
import type { FieldDefinition, FieldValue, RecordInput } from "@crm/core/records";
import { type SubformRow, subformColumns, subformRows } from "@crm/core/records";
import {
  DISCOUNT_FIELDS,
  differentRowCells,
  mergeWriteRows,
  PRODUCT_LINE_FIELDS,
  type RowChoice,
} from "@crm/core/records/write-conflict";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useUserNames } from "@/lib/api/client/hooks";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { valueText } from "@/lib/records/value-text";
import type { ConflictAttempt } from "./use-record-conflict";

type Props = {
  attempt: ConflictAttempt;
  onBack: () => void;
  onSave: (resolution: { input: RecordInput; seen: RecordInput }) => void;
  ownerNames?: Readonly<Record<string, string>>;
};

const productCellLabels = {
  Product_Name: "records.conflict.product",
  Description: "records.conflict.description",
  Quantity: "records.conflict.quantity",
  List_Price: "records.conflict.listPrice",
  Discount: "records.conflict.discount",
  Discount_Percentage: "records.conflict.discountPercentage",
  Line_Tax: "records.conflict.lineTax",
  Price_Book_Name: "records.conflict.priceBook",
} as const;

function readable(value: FieldValue | undefined): string {
  if (value == null || value === "") return "—";
  if (Array.isArray(value)) return value.map(readable).join(", ") || "—";
  if (typeof value === "object")
    return "name" in value && typeof value.name === "string" ? value.name : "—";
  return String(value);
}

export function RecordConflictDialog({ attempt, onBack, onSave, ownerNames = {} }: Props) {
  const t = useUiTranslations();
  const format = useFormat();
  const [choices, setChoices] = useState<Partial<Record<string, RowChoice>>>({});
  const { input, seen, fields, error } = attempt;
  const names = Object.keys(error.current);
  const document = fields.some((field) => PRODUCT_LINE_FIELDS.has(field.apiName));
  const groupDiscount = document && DISCOUNT_FIELDS.every((name) => names.includes(name));
  const groups = names
    .filter((name) => !groupDiscount || name !== "Discount_Percentage")
    .map((name) => {
      const field = fields.find((field) => field.apiName === name);
      const keys = groupDiscount && name === "Discount" ? DISCOUNT_FIELDS : [name];
      if (!field || (!field.subform && !PRODUCT_LINE_FIELDS.has(name)))
        return { name, keys, field, conflicts: null };
      const { conflicts } = mergeWriteRows(
        field,
        seen[name],
        input[name] ?? null,
        error.current[name],
      );
      const ids = [
        ...new Set(
          [seen[name], input[name], error.current[name]].flatMap((value) =>
            subformRows(value).flatMap(({ id }) => (id ? [id] : [])),
          ),
        ),
      ];
      const title = field.subform?.title ?? "Product_Name";
      return {
        name,
        keys,
        field,
        conflicts: conflicts.map((row) => {
          const titleRow = row.mine ?? row.current ?? row.seen;
          const label = titleRow?.[title]
            ? readable(titleRow[title])
            : field.subform
              ? field.label
              : t("records.conflict.row");
          return {
            ...row,
            label: t("records.conflict.numberedRow", { label, number: ids.indexOf(row.id) + 1 }),
          };
        }),
      };
    });
  const rowKey = (name: string, id: string) => JSON.stringify([name, id]);
  const choiceKeys = groups.flatMap(({ name, conflicts }) =>
    conflicts ? conflicts.map(({ id }) => rowKey(name, id)) : [name],
  );
  const person = error.modifiedBy ? ownerNames[error.modifiedBy] : undefined;
  const time = error.modifiedTime && formatDateTime(error.modifiedTime, format);
  const message =
    person && time
      ? t("records.conflict.savedByAt", { person, time })
      : person
        ? t("records.conflict.savedBy", { person })
        : time
          ? t("records.conflict.savedAt", { time })
          : t("records.conflict.saved");

  const text = (field: FieldDefinition | undefined, value: FieldValue | undefined) =>
    (field && value !== undefined ? valueText(field, value, ownerNames, format) : null) ??
    readable(value);

  function lineCells(field: FieldDefinition, own?: SubformRow, other?: SubformRow) {
    if (!own) return <div>{t("records.conflict.rowRemoved")}</div>;
    const columns = subformColumns(field);
    const cells = differentRowCells(field, own, other ?? {});
    return (
      <ul className="pl-2">
        {cells.map((name) => {
          const column = columns.find((column) => column.apiName === name);
          const key = productCellLabels[name as keyof typeof productCellLabels];
          return (
            <li key={name}>
              {column?.label ?? (key ? t(key) : name)}
              {" · "}
              {text(column, own[name])}
            </li>
          );
        })}
      </ul>
    );
  }

  function renderChoice(
    key: string,
    label: string,
    content: (side: RowChoice) => ReactNode,
    line = false,
  ) {
    const sides = (["mine", "current"] as const).map((side) => {
      const Cell = line ? "div" : "td";
      return (
        <Cell key={side} className="min-w-0 p-2 break-words">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={key}
              checked={choices[key] === side}
              onChange={() => setChoices((previous) => ({ ...previous, [key]: side }))}
              aria-label={t(
                side === "mine" ? "records.conflict.chooseMine" : "records.conflict.chooseCurrent",
                { field: label },
              )}
            />
            <span>{t(side === "mine" ? "records.conflict.mine" : "records.conflict.current")}</span>
          </label>
          {content(side)}
        </Cell>
      );
    });
    return (
      <tr key={key} className="border-t border-border align-top">
        <th scope="row" className="p-2">
          {label}
        </th>
        {line ? (
          <td colSpan={2}>
            <div role="radiogroup" aria-label={label} className="grid grid-cols-2">
              {sides}
            </div>
          </td>
        ) : (
          sides
        )}
      </tr>
    );
  }

  function submit() {
    if (choiceKeys.some((key) => !choices[key])) return;
    const next = { ...input };
    for (const { name, field, keys, conflicts } of groups) {
      if (field && conflicts) {
        next[name] = mergeWriteRows(
          field,
          seen[name],
          input[name] ?? null,
          error.current[name],
          (id) => choices[rowKey(name, id)],
        ).rows;
      } else if (choices[name] === "current") {
        for (const key of keys) next[key] = error.current[key] ?? null;
      }
    }
    onSave({ input: next, seen: { ...seen, ...error.current } });
  }

  return (
    <Modal isOpen onClose={onBack} title={t("records.conflict.title")} className="max-w-3xl">
      <p className="mb-4">{message}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          {groups.some(({ conflicts }) => conflicts) ? (
            <colgroup>
              <col />
              <col className="w-1/3" />
              <col className="w-1/3" />
            </colgroup>
          ) : null}
          <thead>
            <tr>
              <th scope="col" className="p-2">
                {t("records.conflict.field")}
              </th>
              <th scope="col" className="p-2">
                {t("records.conflict.mine")}
              </th>
              <th scope="col" className="p-2">
                {t("records.conflict.current")}
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map(({ name, field, keys, conflicts }) => {
              if (field && conflicts)
                return conflicts.map((row) =>
                  renderChoice(
                    rowKey(name, row.id),
                    row.label,
                    (side) =>
                      lineCells(field, row[side], row[side === "mine" ? "current" : "mine"]),
                    true,
                  ),
                );
              return renderChoice(name, field?.label ?? name, (side) => {
                const values = side === "mine" ? input : error.current;
                const percent = values.Discount_Percentage;
                const caption =
                  keys.length > 1 && typeof percent === "number"
                    ? `${percent}%`
                    : text(field, values[name]);
                return <div className="whitespace-pre-wrap">{caption}</div>;
              });
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onPress={onBack}>
          {t("records.conflict.back")}
        </Button>
        <Button
          variant="primary"
          onPress={submit}
          isDisabled={choiceKeys.some((key) => !choices[key])}
        >
          {t("records.conflict.save")}
        </Button>
      </div>
    </Modal>
  );
}

function WithUserNames(props: Props) {
  const ownerNames = useUserNames();
  return <RecordConflictDialog {...props} ownerNames={ownerNames} />;
}

export default function ConflictDialog(props: Props) {
  const service = useOptionalClientRecordService();
  return service ? <WithUserNames {...props} /> : <RecordConflictDialog {...props} />;
}
