"use client";

import type { FieldValue, ModuleMetadata } from "@crm/core/records";
import type { WizardItem } from "@crm/core/wizards/model";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { WidgetFrame } from "@/modules/client-code/widget-frame";
import { QueryResultTable, type TestResult } from "@/modules/developer/query-result";
import { askWizardTool } from "./use-wizard-api";
import type { WizardForm } from "./use-wizard-form";

const DEBOUNCE_MS = 300;
type Result = TestResult | { values: Record<string, FieldValue> };

export function WizardElement({
  orgSlug,
  item,
  form,
  metadata,
  recordId,
  language,
}: {
  orgSlug: string;
  item: Extract<WizardItem, { kind: "query" | "widget" }>;
  form: WizardForm;
  metadata: ModuleMetadata;
  recordId: string | null;
  language: string;
}) {
  const t = useUiTranslations();
  const {
    id: wizardId,
    screen: { id: screen },
    state,
    input,
  } = form;
  const values = useRef(input);
  useEffect(() => {
    values.current = input;
  }, [input]);
  const relevant =
    item.kind === "query"
      ? Object.values(item.parameters).flatMap((binding) =>
          binding.kind === "field"
            ? [[state.values[binding.field], state.hidden.has(binding.field)]]
            : [],
        )
      : state.values;
  const signature = JSON.stringify(relevant);
  const [answer, setAnswer] = useState<{
    signature: string;
    result: Result | null;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void askWizardTool<Result>(
        orgSlug,
        wizardId,
        { kind: "element", screen, item: item.id, record: recordId, values: values.current },
        controller.signal,
      ).then(
        ({ data }) => {
          if (!controller.signal.aborted) setAnswer({ signature, result: data });
        },
        () => {
          if (!controller.signal.aborted) setAnswer({ signature, result: null });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [orgSlug, wizardId, screen, item.id, recordId, signature]);

  if (!answer || (item.kind === "query" && answer.signature !== signature))
    return (
      <Spinner
        label={t(item.kind === "query" ? "wizards.use.queryLoading" : "clientCode.widgets.loading")}
      />
    );
  if (!answer.result)
    return (
      <Alert variant="warning">
        {t(item.kind === "query" ? "wizards.use.queryError" : "clientCode.widgets.unavailable")}
      </Alert>
    );
  if (item.kind === "query" && "rows" in answer.result)
    return <QueryResultTable result={answer.result} users={[]} />;
  if (item.kind === "widget" && "values" in answer.result)
    return (
      <WidgetFrame
        orgSlug={orgSlug}
        widgetId={item.widgetId}
        language={language}
        place={{
          kind: "wizard",
          module: metadata.apiName,
          ...(recordId ? { recordId } : {}),
          values: answer.result.values,
        }}
      />
    );
  return null;
}
