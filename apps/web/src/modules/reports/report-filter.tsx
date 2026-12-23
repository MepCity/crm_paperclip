"use client";

import type { Criteria } from "@crm/core/records";
import { useMemo, useState } from "react";
import {
  type CriteriaDraft,
  criteriaFromDraft,
  EMPTY_CRITERIA,
  isDraftComplete,
  newRow,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { isQuickFilterField, MAX_QUICK_FILTERS } from "./filter";
import type { ReportFields } from "./report-fields";

const FIRST_ROW: CriteriaDraft = { ...EMPTY_CRITERIA, rows: [newRow(EMPTY_CRITERIA)] };

/** Narrows an open report until it is closed; the stored report stays as it is. */
export function ReportFilter({
  module,
  fields,
  busy,
  applied,
  onApply,
}: {
  module: string;
  fields: ReportFields;
  busy: boolean;
  applied: boolean;
  /** Resolves to whether the report now shows this filter. */
  onApply(filter: Criteria | null): Promise<boolean>;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(FIRST_ROW);
  /** Fields of the applied filter; the draft may have moved on. */
  const [names, setNames] = useState<readonly string[]>([]);
  const offered = useMemo(() => fields.fields.filter(isQuickFilterField), [fields.fields]);
  const complete = draft.rows.length > 0 && isDraftComplete(draft, offered);
  const labels = [...new Set(names)].flatMap((name) => {
    const field = offered.find((item) => item.apiName === name);
    return field ? [display.getFieldLabel(module, field)] : [];
  });

  async function clear() {
    if (applied && !(await onApply(null))) return;
    setNames([]);
    setDraft(FIRST_ROW);
  }
  async function apply() {
    if (await onApply(criteriaFromDraft(draft))) setNames(draft.rows.map((row) => row.field));
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          aria-expanded={open}
          onPress={() => {
            fields.load();
            setOpen(!open);
          }}
        >
          <Icons.filter className="size-4" aria-hidden /> {t("reports.filter.title")}
        </Button>
        {applied && (
          <>
            <span>
              {t("reports.filter.by")} <strong>{labels.join(", ")}</strong>
            </span>
            <Button
              variant="secondary"
              size="compact"
              className="px-3"
              isDisabled={busy}
              aria-label={t("reports.filter.remove")}
              onPress={() => void clear()}
            >
              {t("reports.filter.clear")}
            </Button>
          </>
        )}
      </div>
      {open && (
        <section
          aria-label={t("reports.filter.title")}
          className="order-last w-full space-y-4 rounded border border-border bg-surface p-4"
        >
          {fields.status === "error" ? (
            <p role="alert">
              {t("reports.fieldsError")}{" "}
              <Button variant="secondary" size="compact" onPress={fields.load}>
                {t("modules.assignment.retry")}
              </Button>
            </p>
          ) : fields.status !== "ready" ? (
            <p role="status">{t("modules.reports.loadingDetail")}</p>
          ) : (
            <>
              <CriteriaEditor
                module={module}
                fields={offered}
                users={fields.users}
                draft={draft}
                onChange={setDraft}
                maxRows={MAX_QUICK_FILTERS}
              />
              <div className="flex gap-3">
                <Button isDisabled={busy || !complete} onPress={() => void apply()}>
                  {t("reports.filter.apply")}
                </Button>
                <Button variant="secondary" isDisabled={busy} onPress={() => void clear()}>
                  {t("reports.filter.clear")}
                </Button>
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
