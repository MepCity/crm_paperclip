"use client";

import { recordCountModule } from "@crm/core/definitions/report-relations";
import type { FieldDefinition } from "@crm/core/records";
import { compareText } from "@crm/core/text";
import { useRef, useState } from "react";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { ReportResult } from "./port";
import type { ReportItemActions } from "./report-actions";
import { useReportPresenter } from "./report-table";

export interface ReportFields {
  status: "idle" | "loading" | "ready" | "error";
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
  /** Reads them when a form needs them; a failed read is tried again. */
  load(): void;
}

/** Fields of the report's modules this person may see, in alphabetical order, and the people. */
export function useReportFields(
  id: string,
  result: ReportResult,
  read: ReportItemActions["fields"],
): ReportFields {
  const presenter = useReportPresenter(result);
  const display = useMetadataDisplayAdapter();
  const asked = useRef(false);
  const [state, setState] = useState<Omit<ReportFields, "load">>({
    status: "idle",
    fields: [],
    users: [],
  });
  return {
    ...state,
    load() {
      if (asked.current) return;
      asked.current = true;
      setState((current) => ({ ...current, status: "loading" }));
      const failed = () => {
        asked.current = false;
        setState({ status: "error", fields: [], users: [] });
      };
      read(id).then((answer) => {
        if (!answer.ok) return failed();
        const { module } = result;
        const own = (field: FieldDefinition) => display.getFieldLabel(module, field);
        const fields = answer.value.fields
          // A related field gets its full name, already in the person's language.
          .map((field) =>
            recordCountModule(field.apiName) || presenter.isRelated(field)
              ? { ...field, label: presenter.fieldLabel(field), custom: true }
              : field,
          )
          .sort((a, b) => compareText(own(a), own(b)));
        setState({ status: "ready", fields, users: answer.value.users });
      }, failed);
    },
  };
}
