"use client";

import {
  CANVAS_HOME_MODULE,
  type CanvasBlock,
  type CanvasKind,
  type CanvasStyle,
  isFormCanvas,
  type SealedPart,
} from "@crm/core/canvas/model";
import { PLAIN_STATE } from "@crm/core/canvas/rules";
import type { FormatOptions } from "@crm/core/format";
import type { ListQuery, ModuleApiName, RecordData } from "@crm/core/records";
import { EyeOff } from "lucide-react";
import { useMemo } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { isFieldValueEmpty } from "@/components/records/field-format";
import { FieldInput } from "@/components/records/form/field-input";
import { CellValue } from "@/components/records/list/cell-value";
import { SubformField } from "@/components/records/subform/subform-field";
import { SubformTable } from "@/components/records/subform/subform-table";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useRecordList, useUserNames, useViews } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { HomeImage } from "./designed-home";
import type { ModuleFacts } from "./module-facts";
import { CanvasButton } from "./render/action";
import type { CanvasRow } from "./render/list-view";
import { CanvasField, CanvasPortrait } from "./render/pieces";
import { cssOf } from "./render/style";
import type { CanvasParts } from "./render/view";
import "./sample.css";

export const nameOf = (
  facts: Pick<ModuleFacts, "nameField">,
  record: RecordData | null,
): string => {
  const value = record?.fields[facts.nameField];
  return typeof value === "string" ? value : "";
};

/** A few records of the module, as this person may see them, to design with. */
export function useSampleRecords(module: string, count: number): readonly RecordData[] {
  const views = useViews(module as ModuleApiName, { enabled: module !== CANVAS_HOME_MODULE });
  const viewId = views.data?.find((view) => view.isDefault)?.id ?? views.data?.[0]?.id;
  const query: ListQuery = { viewId: viewId ?? "pending", page: 1, perPage: 50 };
  const list = useRecordList(module as ModuleApiName, query, { enabled: viewId !== undefined });
  return useMemo(() => {
    // Records with much to show tell more about a design.
    const filled = (record: RecordData) =>
      Object.values(record.fields).filter((value) => value !== null && value !== "").length;
    return [...(list.data?.records ?? [])]
      .sort((one, other) => filled(other) - filled(one))
      .slice(0, count);
  }, [list.data, count]);
}

/** Parts that show a sample record and do nothing. */
export function useSampleParts(
  facts: ModuleFacts,
  records: readonly RecordData[],
  kind: CanvasKind,
): readonly CanvasRow[] {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const format = useFormat();
  const ownerNames = useUserNames();
  const people = useMemo(
    () => Object.entries(ownerNames).map(([id, name]) => ({ id, name, email: "" })),
    [ownerNames],
  );
  return useMemo(() => {
    const shown: readonly (RecordData | null)[] = records.length ? records : [null];
    const fields = new Map(facts.fields.map((field) => [field.apiName, field]));
    const gone = (text: string) => <span className="canvas-gone">{text}</span>;
    return shown.map((record, index) => {
      const name = nameOf(facts, record) || t("canvas.editor.sampleName");
      const parts: CanvasParts = {
        homeComponent: ({ component, name }) => (
          <Mock
            title={component.title || name || t(`homePages.kinds.${component.kind}`)}
            rows={2}
          />
        ),
        field: (part) => {
          const field = fields.get(part.field);
          if (!field) return gone(t("canvas.editor.goneField"));
          const value = record?.fields[part.field] ?? null;
          const empty = isFieldValueEmpty(field, value);
          if (kind === "print" && field.subform)
            return (
              <SubformTable
                field={field}
                title={field.label}
                value={value}
                format={format}
                ownerNames={ownerNames}
              />
            );
          return (
            <CanvasField
              part={part}
              label={field.label}
              language={language}
              empty={false}
              editing={isFormCanvas(kind)}
            >
              {isFormCanvas(kind) ? (
                <div inert style={cssOf({ ...part.valueStyle, ...part.states?.normal })}>
                  {field.subform ? (
                    <SubformField
                      field={field}
                      title={field.label}
                      value={value}
                      errors={{}}
                      onChange={() => {}}
                      disabled
                    />
                  ) : (
                    <FieldInput
                      field={field}
                      value={value}
                      users={people}
                      onChange={() => {}}
                      hideLabel
                    />
                  )}
                </div>
              ) : empty && field.dataType !== "boolean" ? (
                <span className="canvas-sample">{field.label}</span>
              ) : (
                sampleValue(
                  kind,
                  { field, value, ownerNames, format },
                  field.apiName === facts.nameField,
                )
              )}
            </CanvasField>
          );
        },
        related: (part) => {
          const list = facts.lists.find(({ id }) => id === part.list);
          return list ? <Mock title={list.label} rows={2} /> : gone(t("canvas.editor.goneList"));
        },
        block: (part) =>
          facts.blocks.includes(part.block) ? (
            <SampleBlock block={part.block} name={name} style={part.style} />
          ) : (
            gone(t("canvas.editor.goneBlock"))
          ),
        button: (part) => {
          if (kind === "home")
            return (
              <CanvasButton
                part={part}
                action={{ id: part.id, label: t("canvas.parts.button") }}
                inert
              />
            );
          const action = facts.actions.find(({ id }) => id === part.action);
          return action ? (
            <CanvasButton part={part} action={action} inert />
          ) : (
            gone(t("canvas.editor.goneButton"))
          );
        },
        image: (part) =>
          kind === "home" ? (
            <HomeImage part={part} />
          ) : (
            <CanvasPortrait
              name={
                part.image === "owner" ? (ownerNames[String(record?.fields.Owner)] ?? "A B") : name
              }
              size={part.size}
              round={part.round}
            />
          ),
        sealed: (_part: SealedPart) => (
          <span className="canvas-gone">
            <EyeOff aria-hidden width={14} height={14} />
            {t("canvas.editor.sealed")}
          </span>
        ),
      };
      return { id: record?.id ?? `sample-${index}`, label: name, parts, state: PLAIN_STATE };
    });
  }, [facts, records, kind, t, language, format, ownerNames, people]);
}

function sampleValue(
  kind: CanvasKind,
  props: {
    field: ModuleFacts["fields"][number];
    value: RecordData["fields"][string];
    ownerNames: Readonly<Record<string, string>>;
    format: FormatOptions;
  },
  isName: boolean,
) {
  return kind === "list" ? (
    <CellValue {...props} {...(isName ? { href: "#" } : {})} />
  ) : (
    <FieldValueView {...props} />
  );
}

function Mock({ title, rows }: { title: string; rows: number }) {
  return (
    <div className="canvas-mock">
      <p>{title}</p>
      {Array.from({ length: rows }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical grey bars
        <span key={index} style={{ width: `${88 - index * 22}%` }} />
      ))}
    </div>
  );
}

function SampleBlock({ block, name }: { block: CanvasBlock; name: string; style?: CanvasStyle }) {
  const t = useUiTranslations();
  const title = t(`canvas.blocks.${block}`);
  switch (block) {
    case "title":
      return <h2 className="canvas-title">{name}</h2>;
    case "tags":
      return (
        <div className="canvas-mock-tags">
          <span>{title} 1</span>
          <span>{title} 2</span>
        </div>
      );
    case "status":
      return (
        <div className="canvas-mock-status" title={title}>
          {[1, 2, 3, 4].map((step) => (
            <span key={step} data-done={step < 3 || undefined}>
              {title} {step}
            </span>
          ))}
        </div>
      );
    default:
      return <Mock title={title} rows={block === "timeline" || block === "feeds" ? 4 : 3} />;
  }
}
