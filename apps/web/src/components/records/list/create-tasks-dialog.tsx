"use client";

import type { ModuleApiName } from "@crm/core/records";
import { useState } from "react";
import { DateField } from "@/components/records/form/field-input";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useCreateRecord, useModule } from "@/lib/api/client/hooks";
import { isCalendarDate } from "@/lib/records/calendar-date";
import { BulkDialog, useBulkRun } from "./bulk-dialog";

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
  const tasks = useModule("Tasks");
  const create = useCreateRecord("Tasks");
  const bulk = useBulkRun(recordIds);
  const [subject, setSubject] = useState("");
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [priority, setPriority] = useState<string | null>(null);
  const priorities =
    tasks.data?.fields.find((field) => field.apiName === "Priority")?.picklist ?? [];
  const link = module === "Leads" || module === "Contacts" ? "Who_Id" : "What_Id";

  async function submit() {
    const completed = await bulk.run(async (id) => {
      await create.mutateAsync({
        Subject: subject.trim(),
        [link]: { module, id },
        ...(dueDate ? { Due_Date: dueDate } : {}),
        ...(priority ? { Priority: priority } : {}),
      });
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
      confirmLabel={t("common.actions.save")}
      total={recordIds.length}
      bulk={bulk}
      canConfirm={subject.trim() !== "" && (dueDate === null || isCalendarDate(dueDate))}
      onConfirm={() => void submit()}
      onClose={() => (bulk.doneCount() > 0 ? onDone() : onClose())}
    >
      <p className="text-md text-text">{t("records.bulk.taskHelp", { count: recordIds.length })}</p>
      <TextField
        label={t("records.bulk.subject")}
        isRequired
        maxLength={255}
        value={subject}
        onChange={setSubject}
      />
      {/* Typed like every record form: DD.MM.YYYY, stored as YYYY-MM-DD. */}
      <DateField
        label={t("records.bulk.dueDate")}
        value={dueDate ?? ""}
        onModelChange={setDueDate}
      />
      <Select
        label={t("records.bulk.priority")}
        items={priorities.map((option) => ({ ...option, id: option.storedValue }))}
        selectedKey={priority}
        onSelectionChange={(key) => setPriority(key === null ? null : String(key))}
      >
        {(item) => <SelectItem id={item.id}>{item.displayValue}</SelectItem>}
      </Select>
    </BulkDialog>
  );
}
