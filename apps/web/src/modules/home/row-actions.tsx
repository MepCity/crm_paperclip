"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DeleteNote } from "@/components/records/delete-note";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuDivider, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { type RecordAccess, useRecordPermission } from "@/lib/access";
import { useDeleteRecords, useUpdateRecord } from "@/lib/api/client/hooks";
import { messageOr } from "@/lib/api/client/message-or";
import { moduleRecordEditPath } from "@/lib/crm-paths";
import { CALLS_FORM_CANCELLED_STATUS } from "@/modules/calls/calls-form-rules";
import { closeTaskPatch } from "@/modules/tasks/tasks-closing";

/** Seen when the row is under the pointer or holds the focus, and always where nothing hovers. */
const HIDDEN_UNTIL_NEEDED =
  "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 pointer-coarse:opacity-100";

/** What can be done with one record of the home page without opening it. */
export function RowActions({
  orgSlug,
  module,
  id,
  name,
  access,
  completed = false,
  pencil = false,
  onProblem,
}: {
  orgSlug: string;
  module: string;
  id: string;
  /** Of the record, for the names of the buttons. */
  name: string;
  access: RecordAccess | undefined;
  completed?: boolean;
  /** Lists edit a task with a button of its own; the open activities have it in the menu. */
  pencil?: boolean;
  onProblem(message: string | null): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const router = useRouter();
  const client = useQueryClient();
  const edits = useRecordPermission(module, "edit", access);
  const deletes = useRecordPermission(module, "delete", access);
  const update = useUpdateRecord(module);
  const remove = useDeleteRecords(module);
  const [asking, setAsking] = useState<"delete" | "cancel" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const editPath = moduleRecordEditPath(orgSlug, module, id);
  const task = module === "Tasks";
  const call = module === "Calls";
  const small = task && pencil;
  if (!edits && !(deletes && !small)) return null;

  const refresh = () => client.invalidateQueries({ queryKey: ["home", orgSlug] });
  async function complete() {
    if (call) return router.push(`${editPath}?intent=complete`);
    onProblem(null);
    try {
      await update.mutateAsync({ id, input: closeTaskPatch() });
      await refresh();
    } catch (error) {
      onProblem(messageOr(error, t("common.error")));
    }
  }
  async function confirm() {
    setProblem(null);
    try {
      if (asking === "delete") await remove.mutateAsync([id]);
      else
        await update.mutateAsync({
          id,
          input: { Outgoing_Call_Status: CALLS_FORM_CANCELLED_STATUS },
        });
      setAsking(null);
      await refresh();
    } catch (error) {
      setProblem(messageOr(error, t("common.error")));
    }
  }
  const ask = (what: "delete" | "cancel") => {
    setProblem(null);
    setAsking(what);
  };
  const edit = () => router.push(editPath);

  return (
    <>
      <span className={`inline-flex items-center ${HIDDEN_UNTIL_NEEDED}`}>
        {small && (
          <Button
            variant="icon"
            size="compact"
            aria-label={t("homePages.rows.edit", { name })}
            onPress={edit}
          >
            <Icons.timelinePencil aria-hidden className="size-4" />
          </Button>
        )}
        {(task || call) && edits && !completed && (
          <Button
            variant="icon"
            size="compact"
            aria-label={t("homePages.rows.complete", { name })}
            isDisabled={update.isPending}
            onPress={() => void complete()}
          >
            <Icons.success aria-hidden className="size-4 text-success" />
          </Button>
        )}
        {!small && (
          <MenuTrigger>
            <Button variant="icon" size="compact" aria-label={t("homePages.rows.more", { name })}>
              <Icons.ellipsis aria-hidden className="size-4" />
            </Button>
            <Menu aria-label={t("homePages.rows.more", { name })}>
              {call && edits && !completed && (
                <>
                  <MenuItem onAction={() => router.push(`${editPath}?intent=reschedule`)}>
                    {t("work.calls.reschedule")}
                  </MenuItem>
                  <MenuItem onAction={() => ask("cancel")}>{t("common.actions.cancel")}</MenuItem>
                  <MenuDivider />
                </>
              )}
              {edits && <MenuItem onAction={edit}>{t("common.actions.edit")}</MenuItem>}
              {deletes && (
                <MenuItem onAction={() => ask("delete")}>{t("common.actions.delete")}</MenuItem>
              )}
            </Menu>
          </MenuTrigger>
        )}
      </span>
      {asking && (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setAsking(null)}
          title={
            asking === "delete"
              ? t("records.detail.deleteTitle", { module: display.getModuleSingular(module) })
              : t("work.calls.cancel")
          }
          message={
            asking === "delete"
              ? t("records.detail.deleteMessage", { name })
              : t("work.calls.cancelConfirmMessage")
          }
          details={asking === "delete" && <DeleteNote module={module} ids={[id]} />}
          confirmLabel={asking === "delete" ? t("common.actions.delete") : t("work.calls.cancel")}
          cancelLabel={t("common.actions.cancel")}
          tone={asking === "delete" ? "danger" : "default"}
          busy={remove.isPending || update.isPending}
          errorMessage={problem ?? undefined}
          onConfirm={confirm}
        />
      )}
    </>
  );
}
