"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  type GuidedAnswer,
  type GuidedModule,
  type GuidedProduct,
  type GuidedQuestion,
  guidedInputKind,
} from "@crm/core/records/cpq";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DecimalInput, type DecimalValue } from "@/components/ui/decimal-field";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { controlClass } from "@/modules/automation-rules/controls";
import { formatMoney } from "./money";

interface Answer {
  options?: readonly string[];
  from?: DecimalValue;
  to?: DecimalValue;
  flag?: boolean | null;
  text?: string;
}
type Found = { products: readonly GuidedProduct[]; total: number };
const PAUSE_MS = 250;
const NO_ANSWERS: Readonly<Record<string, Answer>> = {};

const isOpen = ({ options, from, to, flag, text }: Answer) =>
  !options?.length &&
  typeof from !== "number" &&
  typeof to !== "number" &&
  typeof flag !== "boolean" &&
  !text?.trim();

/** Asks the questions of a guided flow; every answer narrows the products it offers. */
export function GuidedDialog({
  name,
  questions,
  fields,
  search,
  room = Number.POSITIVE_INFINITY,
  onAdd,
  onClose,
}: {
  name: string;
  questions: readonly GuidedQuestion[];
  /** What the reader may see; a question about anything else is not asked. */
  fields: Readonly<Record<GuidedModule, readonly FieldDefinition[]>>;
  search: (answers: readonly GuidedAnswer[]) => Promise<Found | null>;
  /** The most products that can be added. */
  room?: number;
  /** Absent in a preview, which adds nothing. */
  onAdd?: (products: readonly GuidedProduct[]) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [answers, setAnswers] = useState(NO_ANSWERS);
  const [at, setAt] = useState(0);
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState(false);
  /** Chosen products stay chosen while the list narrows. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, GuidedProduct>>(new Map());
  const ask = useRef(search);
  ask.current = search;
  const last = questions.length;
  const given: GuidedAnswer[] = Object.entries(answers).flatMap(([place, answer]) => {
    if (isOpen(answer)) return [];
    const [question = 0, input = 0] = place.split(".").map(Number);
    const { options, from, to, flag, text } = answer;
    return [
      {
        question,
        input,
        ...(options?.length ? { options: [...options] } : {}),
        ...(typeof from === "number" ? { from } : {}),
        ...(typeof to === "number" ? { to } : {}),
        ...(typeof flag === "boolean" ? { flag } : {}),
        ...(text?.trim() ? { text: text.trim() } : {}),
      },
    ];
  });
  const key = JSON.stringify(given);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      const answer = await ask.current(JSON.parse(key)).catch(() => null);
      if (!current) return;
      setFailed(answer === null);
      if (answer) setFound(answer);
    }, PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key]);
  const question = questions[at];
  const products = found?.products ?? [];
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="guided-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(860px, 95vw)" }}
    >
      <div className="space-y-5 p-8">
        <h2 id="guided-title" className="font-semibold text-text text-xl">
          {name}
        </h2>
        {question ? (
          <section aria-label={question.title} className="space-y-4">
            <p className="text-sm text-text-muted">
              {t("cpq.guided.step", { n: at + 1, count: last })}
            </p>
            <h3 className="font-semibold text-lg text-text">{question.title}</h3>
            <p className="whitespace-pre-line text-md text-text">{question.text}</p>
            {question.inputs.map(({ module, field: apiName }, index) => {
              const field = fields[module].find((one) => one.apiName === apiName);
              if (!field) return null;
              const place = `${at}.${index}`;
              return (
                <AnswerInput
                  key={place}
                  module={module}
                  field={field}
                  label={display.getFieldLabel(module, field)}
                  value={answers[place] ?? {}}
                  onChange={(next) => setAnswers((now) => ({ ...now, [place]: next }))}
                />
              );
            })}
          </section>
        ) : (
          <section aria-label={t("cpq.guided.results")} className="space-y-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("cpq.product.product")}</TableHead>
                  <TableHead>{t("cpq.guided.code")}</TableHead>
                  <TableHead>{t("cpq.product.unitPrice")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody columnCount={3} emptyMessage={t("cpq.guided.noProducts")}>
                {products.map((product) => (
                  <TableRow key={product.id}>
                    <TableCell>
                      {onAdd ? (
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={chosen.has(product.id)}
                            onChange={(event) => {
                              const next = new Map(chosen);
                              if (event.target.checked) next.set(product.id, product);
                              else next.delete(product.id);
                              setChosen(next);
                            }}
                          />
                          {product.name}
                        </label>
                      ) : (
                        product.name
                      )}
                    </TableCell>
                    <TableCell>{product.code}</TableCell>
                    <TableCell>
                      {product.unitPrice === null ? "" : formatMoney(product.unitPrice, format)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {found && found.total > products.length && (
              <p className="text-sm text-text-muted">
                {t("cpq.guided.more", { shown: products.length, count: found.total })}
              </p>
            )}
          </section>
        )}
        <p role="status" className="text-sm text-text-muted">
          {failed
            ? t("cpq.guided.failed")
            : found
              ? t("cpq.guided.found", { count: found.total })
              : t("cpq.guided.searching")}
        </p>
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            variant="ghost"
            isDisabled={!given.length && at === 0}
            onPress={() => {
              setAnswers(NO_ANSWERS);
              setChosen(new Map());
              setAt(0);
            }}
          >
            {t("cpq.guided.startOver")}
          </Button>
          <Button variant="secondary" onPress={onClose}>
            {t("cpq.cancel")}
          </Button>
          {at > 0 && (
            <Button variant="secondary" onPress={() => setAt(at - 1)}>
              {t(question ? "cpq.guided.previous" : "cpq.guided.editInputs")}
            </Button>
          )}
          {question && (
            <Button onPress={() => setAt(at + 1)}>
              {t(at + 1 === last ? "cpq.guided.showResults" : "cpq.next")}
            </Button>
          )}
          {!question && onAdd && (
            <Button
              isDisabled={!chosen.size || chosen.size > room}
              onPress={() => onAdd([...chosen.values()])}
            >
              {t("cpq.guided.add", { count: chosen.size })}
            </Button>
          )}
        </div>
      </div>
    </TopAlignedModal>
  );
}

function AnswerInput({
  module,
  field,
  label,
  value,
  onChange,
}: {
  module: GuidedModule;
  field: FieldDefinition;
  label: string;
  value: Answer;
  onChange: (value: Answer) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const kind = guidedInputKind(field);
  if (kind === "options") {
    const options = (field.picklist ?? []).filter(({ storedValue }) => storedValue !== "-None-");
    return (
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm text-text-muted">{label}</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {options.map((option) => (
            <label key={option.storedValue} className="flex items-center gap-2 text-md text-text">
              <input
                type="checkbox"
                checked={value.options?.includes(option.storedValue) ?? false}
                onChange={(event) =>
                  onChange({
                    options: event.target.checked
                      ? [...(value.options ?? []), option.storedValue]
                      : value.options?.filter((one) => one !== option.storedValue),
                  })
                }
              />
              {display.getPicklistOptionLabel(module, field.apiName, option, field.globalSet)}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  if (kind === "flag")
    return (
      <label className="flex flex-col gap-1 text-sm text-text-muted">
        {label}
        <select
          className={`${controlClass} w-48`}
          value={typeof value.flag === "boolean" ? String(value.flag) : ""}
          onChange={(event) =>
            onChange({ flag: event.target.value === "" ? null : event.target.value === "true" })
          }
        >
          <option value="">{t("cpq.guided.any")}</option>
          <option value="true">{t("cpq.guided.yes")}</option>
          <option value="false">{t("cpq.guided.no")}</option>
        </select>
      </label>
    );
  if (kind === "range")
    return (
      <fieldset className="space-y-1">
        <legend className="text-sm text-text-muted">{label}</legend>
        <div className="flex flex-wrap gap-3">
          {(["from", "to"] as const).map((end) => (
            <div key={end} className="flex items-center gap-2 text-sm text-text-muted">
              {t(`cpq.guided.${end}`)}
              <DecimalInput
                label={`${label} ${t(`cpq.guided.${end}`)}`}
                aria-label={`${label} ${t(`cpq.guided.${end}`)}`}
                className={`${controlClass} w-32`}
                maximumFractionDigits={9}
                value={value[end] ?? null}
                onChange={(next) => onChange({ ...value, [end]: next })}
              />
            </div>
          ))}
        </div>
      </fieldset>
    );
  return (
    <label className="flex flex-col gap-1 text-sm text-text-muted">
      {label}
      <input
        className={controlClass}
        value={value.text ?? ""}
        onChange={(event) => onChange({ text: event.target.value })}
      />
    </label>
  );
}
