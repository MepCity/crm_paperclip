"use client";

import type { ReportDefinition, ReportInput } from "@crm/core/definitions";
import { useUiTranslations } from "@/i18n/client-provider";
import { readyTexts } from "./ready-made";
import type { ReportBuilderActions } from "./report-actions";
import { ReportBuilder } from "./report-builder";
import {
  folderName,
  folderOfName,
  reportDescription,
  reportPath,
  reportTitle,
  storedTexts,
} from "./report-paths";

export function ReportEditScreen({
  orgSlug,
  definition,
  folders,
  actions,
}: {
  orgSlug: string;
  /** A ready-made report has its own id here, too, and revision 0 until somebody changes it. */
  definition: ReportInput & Pick<ReportDefinition, "id" | "revision">;
  folders: readonly string[];
  actions: ReportBuilderActions;
}) {
  const t = useUiTranslations();
  const ready = readyTexts(definition.id, definition);
  const item = { ...definition, ...(ready ? { ready } : {}) };
  return (
    <ReportBuilder
      module={definition.module}
      initial={{
        ...definition,
        name: reportTitle(item, t),
        description: reportDescription(item, t),
        folder: folderName(definition.folder, t),
      }}
      folders={folders.map((folder) => folderName(folder, t))}
      actions={{
        ...actions,
        save: (input, options) =>
          actions.save(
            {
              ...("id" in options ? storedTexts(definition.id, input, t) : input),
              folder: folderOfName(input.folder, t),
            },
            options,
          ),
      }}
      onCancel={() => window.location.assign(reportPath(orgSlug, definition.id))}
      onSaved={(report) => window.location.assign(reportPath(orgSlug, report.readyId ?? report.id))}
    />
  );
}
