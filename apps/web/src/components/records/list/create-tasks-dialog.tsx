"use client";

import type { FieldValue, ModuleApiName, RecordInput } from "@crm/core/records";
import { useMemo, useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import { formPayload } from "@/components/records/form/form-model";
import { FormRow } from "@/components/records/form/form-row";
import { validateRecordForm } from "@/components/records/form/form-validation";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useCreateRecord, useModule, useUsers } from "@/lib/api/client/hooks";
import { useCurrentUserId } from "@/lib/preferences";
import { buildTasksFormDefaults } from "@/modules/tasks/tasks-form-rules";
import { BulkDialog, useBulkRun } from "./bulk-dialog";

const FIELDS = ["Owner", "Subject", "Due_Date", "What_Id", "Status", "Priority", "Remind_At"];

/** Creates one task for each selected record; people are linked as Contact, others as Related To. */
export function CreateTasksDialog({
  module,
  recordIds,
  onClose,
  onDone,
}: {
  module: ModuleApiName;
  recordIds: readonly string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const texts = useValidationTexts();
  const tasks = useModule("Tasks").data;
  const users = useUsers();
  const me = useCurrentUserId();
  const create = useCreateRecord("Tasks");
  const bulk = useBulkRun(recordIds);
  const [entered, setEntered] = useState<Record<string, FieldValue>>({});
  const [more, setMore] = useState(false);
  const link = module === "Leads" || module === "Contacts" ? "Who_Id" : "What_Id";
  // A field that the layout, the profile or the link of the record takes away is not asked for.
  const fields = useMemo(() => {
    const own = tasks ? adapter.adaptModule(tasks).fields : [];
    return [...FIELDS, ...(more ? ["Description"] : [])].flatMap((name) => {
      const field = name === link ? undefined : own.find(({ apiName }) => apiName === name);
      return field?.views.create && !field.readOnly ? [field] : [];
    });
  }, [tasks, adapter, more, link]);
  const values: Record<string, FieldValue> = {
    ...(tasks ? buildTasksFormDefaults(tasks) : {}),
    ...(me ? { Owner: me } : {}),
    ...entered,
  };
  const invalid = validateRecordForm(fields, values, (field) => field.label, texts);

  async function submit() {
    const input: RecordInput = formPayload(fields, values, {});
    const completed = await bulk.run(async (id) => {
      await create.mutateAsync({ ...input, [link]: { module, id } });
    });
    if (!completed) return;
    toast({
      variant: "success",
      title: t("records.bulk.createTask"),
      message: t("records.bulk.tasksCreated", { count: recordIds.length }),
    });
    onDone();
  }

  return (
    <BulkDialog
      title={t("records.bulk.createTask")}
      activity={{ more: more || !tasks ? undefined : () => setMore(true) }}
      confirmLabel={t("common.actions.save")}
      total={recordIds.length}
      bulk={bulk}
      canConfirm={fields.length > 0 && Object.keys(invalid).length === 0}
      onConfirm={() => void submit()}
      onClose={() => (bulk.doneCount() > 0 ? onDone() : onClose())}
    >
      {tasks ? null : <Spinner label={t("common.loading")} />}
      {fields.map((field) => {
        const id = `bulk-task-${field.apiName}`;
        return (
          <div key={field.apiName} data-form-field={field.apiName} data-form-type={field.dataType}>
            <FormRow label={field.label} controlId={id} column="full" required={field.required}>
              <FieldInput
                id={id}
                hideLabel
                field={field}
                value={values[field.apiName] ?? null}
                onChange={(value) =>
                  setEntered((before) => ({ ...before, [field.apiName]: value }))
                }
                disabled={bulk.busy}
                dueDate={typeof values.Due_Date === "string" ? values.Due_Date : null}
                users={users.data?.map(({ userId, name, email }) => ({ id: userId, name, email }))}
              />
            </FormRow>
          </div>
        );
      })}
    </BulkDialog>
  );
}
