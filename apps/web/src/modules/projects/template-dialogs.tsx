"use client";

import type { FieldValue, RecordData, RecordInput } from "@crm/core/records";
import {
  MILESTONES,
  PROJECT_TEMPLATES,
  PROJECTS,
  type TemplateTask,
} from "@crm/core/records/projects";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import { formSaveFieldErrors } from "@/components/records/form/form-save-error";
import { Button } from "@/components/ui/button";
import { RecordChoice } from "@/components/ui/record-choice";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useModulePermission } from "@/lib/access";
import {
  invalidateModuleLists,
  useAllRecordPages,
  useCreateRecord,
  useDeleteRecords,
  useUpdateRecord,
} from "@/lib/api/client/hooks";
import { useClientRecordService, useOrgSlug } from "@/lib/api/client/provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { ActionDialog } from "../appointments/action-dialog";
import { useChangeFailed, useCheck, useFields } from "./use-plan";

const rowsIn = (template: RecordData, field: "Milestones" | "Tasks") =>
  (template.fields[field] ?? []) as unknown as readonly TemplateTask[];

/** The days from the first to the last day of the plan; a plan without days has none. */
export function planLength(template: RecordData): number {
  const due = rowsIn(template, "Milestones") as unknown as readonly { due: number | null }[];
  const ends = [
    ...due.flatMap(({ due: day }) => (day === null ? [] : [day + 1])),
    ...rowsIn(template, "Tasks").flatMap(({ start, days }) =>
      start === null ? [] : [start + days],
    ),
  ];
  return Math.max(0, ...ends);
}

/**
 * A new project by name and first day, with the plan of a template if one is chosen. It opens
 * once it is there. `initial` is what the deal or account it starts from already knows.
 */
export function CreateProjectDialog({
  initial = {},
  onClose,
}: {
  initial?: RecordInput;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  const service = useClientRecordService();
  const fields = useFields(PROJECTS);
  const check = useCheck(fields);
  const create = useCreateRecord(PROJECTS);
  const remove = useDeleteRecords(PROJECT_TEMPLATES);
  const rename = useUpdateRecord(PROJECT_TEMPLATES);
  const templateName = useFields(PROJECT_TEMPLATES).get("Template_Name");
  const mayPlan = useModulePermission("Tasks", "create");
  const mayDelete = useModulePermission(PROJECTS, "delete");
  const failed = useChangeFailed();
  const templates =
    useAllRecordPages(PROJECT_TEMPLATES, { viewId: "all-project-templates", perPage: 100 }).data ??
    [];
  const [values, setValues] = useState<Record<string, FieldValue>>({
    Project_Name: initial.Project_Name ?? null,
    Start_Date: initial.Start_Date ?? null,
  });
  const [chosen, setChosen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const template = templates.find(({ id }) => id === chosen);
  const [newName, setNewName] = useState<FieldValue | undefined>(undefined);
  const [nameError, setNameError] = useState<string>();
  const renaming = newName !== undefined;
  const stopRenaming = () => {
    setNewName(undefined);
    setNameError(undefined);
  };
  const saveName = () => {
    if (!template || rename.isPending) return;
    setNameError(undefined);
    rename.mutate(
      { id: template.id, input: { Template_Name: String(newName ?? "") } },
      {
        onSuccess: stopRenaming,
        onError: (error) => {
          const refused = formSaveFieldErrors(error)?.Template_Name;
          if (refused) setNameError(refused);
          else failed(error);
        },
      },
    );
  };
  const input = (name: string, errors: Readonly<Record<string, string>>, busy: boolean) => {
    const field = fields.get(name);
    return field ? (
      <FieldInput
        field={{ ...field, required: field.required || (name === "Start_Date" && !!template) }}
        value={values[name] ?? null}
        onChange={(value) => setValues((current) => ({ ...current, [name]: value }))}
        disabled={busy}
        {...(errors[name] ? { errorMessage: errors[name] } : {})}
      />
    ) : null;
  };
  return (
    <ActionDialog
      title={t("projects.template.create")}
      submitLabel={t("common.actions.save")}
      fields={["Project_Name", "Start_Date"]}
      disabled={asking || renaming}
      onSubmit={async () => {
        check(["Project_Name", "Start_Date"], values);
        const all = { ...initial, ...values };
        let id: string;
        if (template) {
          if (!service.projectFromTemplate) throw new Error("Templates need the server.");
          id = (await service.projectFromTemplate(template.id, all)).id;
          for (const module of [PROJECTS, MILESTONES, "Tasks"])
            invalidateModuleLists(queryClient, orgSlug, module);
        } else id = (await create.mutateAsync(all)).id;
        router.push(moduleRecordPath(orgSlug, PROJECTS, id));
      }}
      onClose={onClose}
    >
      {(errors, busy) => (
        <>
          {input("Project_Name", errors, busy)}
          {mayPlan ? (
            <RecordChoice
              label={t("projects.template.one")}
              value={chosen}
              options={[
                { value: null, label: t("projects.template.none") },
                ...templates.map(({ id, fields: { Template_Name: name } }) => ({
                  value: id,
                  label: String(name),
                })),
              ]}
              onChange={(value) => {
                setChosen(value);
                setAsking(false);
                stopRenaming();
              }}
              disabled={busy}
              searchable
            />
          ) : null}
          {template ? (
            <div className="flex flex-col items-start gap-2 text-md text-text">
              <p>
                {t("projects.template.holds", {
                  milestones: rowsIn(template, "Milestones").length,
                  tasks: rowsIn(template, "Tasks").length,
                  days: planLength(template),
                })}
              </p>
              {asking ? (
                <div role="alert" className="flex flex-wrap items-center gap-2">
                  <span>
                    {t("projects.template.deleteText", {
                      name: String(template.fields.Template_Name),
                    })}
                  </span>
                  <Button
                    variant="danger"
                    isPending={remove.isPending}
                    onPress={() =>
                      remove.mutate([template.id], {
                        onSuccess: () => {
                          setChosen(null);
                          setAsking(false);
                        },
                        onError: failed,
                      })
                    }
                  >
                    {t("common.actions.delete")}
                  </Button>
                  <Button variant="secondary" onPress={() => setAsking(false)}>
                    {t("common.actions.cancel")}
                  </Button>
                </div>
              ) : renaming && templateName ? (
                // Enter renames; without this it would create the project.
                // biome-ignore lint/a11y/noStaticElementInteractions: the input inside has the focus.
                <div
                  className="flex w-full flex-col items-start gap-2"
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement))
                      return;
                    event.preventDefault();
                    saveName();
                  }}
                >
                  <div className="w-full">
                    <FieldInput
                      field={templateName}
                      value={newName}
                      onChange={setNewName}
                      disabled={rename.isPending}
                      {...(nameError ? { errorMessage: nameError } : {})}
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" isPending={rename.isPending} onPress={saveName}>
                      {t("projects.template.renameSave")}
                    </Button>
                    <Button variant="ghost" onPress={stopRenaming}>
                      {t("common.actions.cancel")}
                    </Button>
                  </div>
                </div>
              ) : mayDelete ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="ghost"
                    isDisabled={busy}
                    onPress={() => setNewName(String(template.fields.Template_Name))}
                  >
                    {t("projects.template.rename")}
                  </Button>
                  <Button variant="ghost" isDisabled={busy} onPress={() => setAsking(true)}>
                    {t("projects.template.delete")}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
          {input("Start_Date", errors, busy)}
        </>
      )}
    </ActionDialog>
  );
}

/** Keeps the milestones and tasks of a project for the next one like it. */
export function SaveAsTemplateDialog({
  project,
  onClose,
}: {
  project: RecordData;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  const service = useClientRecordService();
  const fields = useFields(PROJECT_TEMPLATES);
  const check = useCheck(fields);
  const [values, setValues] = useState<Record<string, FieldValue>>({
    Template_Name: project.fields.Project_Name ?? null,
    Description: null,
  });
  return (
    <ActionDialog
      title={t("projects.template.save")}
      submitLabel={t("common.actions.save")}
      fields={["Template_Name", "Description"]}
      onSubmit={async () => {
        check(["Template_Name", "Description"], values);
        if (!service.saveProjectAsTemplate) throw new Error("Templates need the server.");
        await service.saveProjectAsTemplate(project.id, {
          name: String(values.Template_Name ?? ""),
          description: values.Description ? String(values.Description) : null,
        });
        invalidateModuleLists(queryClient, orgSlug, PROJECT_TEMPLATES);
        toast({ variant: "success", title: t("projects.template.saved") });
      }}
      onClose={onClose}
    >
      {(errors, busy) => (
        <>
          <p className="text-md text-text">{t("projects.template.saveText")}</p>
          {["Template_Name", "Description"].map((name) => {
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
          })}
        </>
      )}
    </ActionDialog>
  );
}
