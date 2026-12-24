"use client";

import type { FieldValue, RecordData } from "@crm/core/records";
import { MILESTONES, PROJECTS } from "@crm/core/records/projects";
import { useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import { useUiTranslations } from "@/i18n/client-provider";
import { useCreateRecord, useUpdateRecord } from "@/lib/api/client/hooks";
import { ActionDialog } from "../appointments/action-dialog";
import { useCheck, useFields, useRefreshProject } from "./use-plan";

const FIELDS = ["Milestone_Name", "Due_Date"] as const;

export function MilestoneDialog({
  projectId,
  milestone,
  sequence,
  onClose,
}: {
  projectId: string;
  milestone?: RecordData;
  /** Place of a new one among those of the same day. */
  sequence: number;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const fields = useFields(MILESTONES);
  const check = useCheck(fields);
  const create = useCreateRecord(MILESTONES);
  const update = useUpdateRecord(MILESTONES);
  const refresh = useRefreshProject(projectId);
  const [values, setValues] = useState<Record<string, FieldValue>>(() =>
    Object.fromEntries(FIELDS.map((name) => [name, milestone?.fields[name] ?? null])),
  );
  return (
    <ActionDialog
      title={t(milestone ? "projects.plan.editMilestone" : "projects.plan.newMilestone")}
      submitLabel={t("common.actions.save")}
      fields={FIELDS}
      onSubmit={async () => {
        check(FIELDS, values);
        if (milestone) await update.mutateAsync({ id: milestone.id, input: values });
        else
          await create.mutateAsync({
            ...values,
            Sequence: sequence,
            Project: { module: PROJECTS, id: projectId },
          });
        refresh();
      }}
      onClose={onClose}
    >
      {(errors, busy) =>
        FIELDS.map((name) => {
          const field = fields.get(name);
          return field ? (
            <FieldInput
              key={name}
              field={field}
              value={values[name] ?? null}
              onChange={(value) => setValues((current) => ({ ...current, [name]: value }))}
              disabled={busy}
              {...(errors[name] ? { errorMessage: errors[name] } : {})}
            />
          ) : null;
        })
      }
    </ActionDialog>
  );
}
