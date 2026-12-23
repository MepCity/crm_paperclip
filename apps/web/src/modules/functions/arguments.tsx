"use client";

import {
  ARGUMENT_TYPES,
  type ArgumentType,
  type FunctionArgument,
  MAX_ARGUMENTS,
} from "@crm/core/functions/model";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { ArgumentValue } from "./value-input";

/** An argument keeps its key while others come and go. */
export type ArgumentDraft = FunctionArgument & { key: string };

export function ArgumentsPanel({
  list,
  modules,
  onChange,
}: {
  list: readonly ArgumentDraft[];
  modules: readonly string[];
  onChange: (list: ArgumentDraft[]) => void;
}) {
  const t = useUiTranslations();
  const set = (key: string, change: Partial<ArgumentDraft>) =>
    onChange(list.map((item) => (item.key === key ? { ...item, ...change } : item)));
  return (
    <section aria-label={t("functions.arguments")} className="space-y-3">
      <h3 className="text-lg font-semibold text-text">{t("functions.arguments")}</h3>
      <p className="text-sm text-text-muted">
        {t(list.length ? "functions.argumentsHint" : "functions.noArguments")}
      </p>
      {list.map(({ key, name, type, value }, index) => (
        <fieldset
          key={key}
          aria-label={t("functions.argument", { count: index + 1 })}
          className="space-y-2 rounded-md border border-border p-3"
        >
          <div className="flex flex-wrap items-end gap-2">
            <Labeled label={t("functions.argumentName")}>
              <input
                className={`${controlClass} w-36 font-mono`}
                maxLength={50}
                value={name}
                onChange={(event) => set(key, { name: event.target.value })}
              />
            </Labeled>
            <Choice<ArgumentType>
              label={t("functions.argumentType")}
              value={type}
              options={ARGUMENT_TYPES.map((id) => ({ id, label: t(`functions.types.${id}`) }))}
              onChange={(next) => set(key, { type: next, value: null })}
            />
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("functions.removeArgument", { count: index + 1 })}
              onPress={() => onChange(list.filter((item) => item.key !== key))}
            >
              {t("criteria.remove")}
            </Button>
          </div>
          <ArgumentValue
            key={type}
            label={t("functions.argumentDefault")}
            type={type}
            value={value}
            modules={modules}
            onChange={(next) => set(key, { value: next })}
          />
        </fieldset>
      ))}
      <Button
        variant="secondary"
        size="sm"
        isDisabled={list.length >= MAX_ARGUMENTS}
        onPress={() =>
          onChange([...list, { key: crypto.randomUUID(), name: "", type: "string", value: null }])
        }
      >
        {t("functions.addArgument")}
      </Button>
    </section>
  );
}
