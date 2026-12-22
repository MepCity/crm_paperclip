"use client";

import type { ReportDefinition } from "@crm/core/definitions";
import type { ReportBuilderActions } from "./report-actions";
import { ReportBuilder } from "./report-builder";
import { reportPath } from "./report-paths";

export function ReportEditScreen({
  orgSlug,
  definition,
  folders,
  actions,
}: {
  orgSlug: string;
  definition: ReportDefinition;
  folders: readonly string[];
  actions: ReportBuilderActions;
}) {
  return (
    <ReportBuilder
      module={definition.module}
      initial={definition}
      folders={folders}
      actions={actions}
      onCancel={() => window.location.assign(reportPath(orgSlug, definition.id))}
      onSaved={(report) => window.location.assign(reportPath(orgSlug, report.id))}
    />
  );
}
