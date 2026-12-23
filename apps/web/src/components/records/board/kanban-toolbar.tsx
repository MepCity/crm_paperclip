"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useToolPermission } from "@/lib/access";
import { useModule } from "@/lib/api/client/hooks";
import { KanbanManageDialog } from "./kanban-manage-dialog";
import { useSelectedKanbanView } from "./kanban-selection";
import { KanbanViewDialog } from "./kanban-view-dialog";

const CREATE_VALUE = "__create_kanban_view__";
const MANAGE_VALUE = "__manage_kanban_views__";

/** Chooses, creates and changes the saved Kanban views of a module. */
export function KanbanToolbar({ module, linkField }: { module: string; linkField: string }) {
  const t = useUiTranslations();
  const { views, view, select } = useSelectedKanbanView(module);
  const adapter = useMetadataDisplayAdapter();
  const metadata = useModule(module);
  const mayManage = useToolPermission("manageViews");
  const [dialog, setDialog] = useState<"edit" | "create" | "manage" | null>(null);

  return (
    <>
      <span className="relative inline-flex h-[27px] w-[109px] items-center">
        <select
          aria-label={t("records.kanban.grouping")}
          className="h-full w-full appearance-none rounded border border-control-border bg-surface pl-2 pr-6 text-sm text-(--color-text-muted) outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          value={view?.id ?? ""}
          onChange={(event) => {
            const chosen = event.target.value;
            if (chosen === CREATE_VALUE) setDialog("create");
            else if (chosen === MANAGE_VALUE) setDialog("manage");
            else select(chosen);
          }}
        >
          {view ? null : <option value="" />}
          {views.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
          {mayManage ? <option value={CREATE_VALUE}>{t("records.kanban.create")}</option> : null}
          <option value={MANAGE_VALUE}>{t("records.kanban.manage")}</option>
        </select>
        <Icons.recordFormCaret
          aria-hidden
          className="pointer-events-none absolute right-3 h-[5px] w-2 text-(--color-text-muted)"
        />
      </span>
      <Button
        variant="ghost"
        aria-label={t("records.kanban.settings")}
        isDisabled={!view || !mayManage}
        onPress={() => setDialog("edit")}
      >
        <Icons.boardEdit aria-hidden className="h-4 w-4" />
      </Button>
      <KanbanManageDialog
        open={dialog === "manage"}
        views={views}
        fieldLabel={(apiName) => {
          const field = metadata.data?.fields.find((item) => item.apiName === apiName);
          return field ? adapter.getFieldLabel(module, field) : apiName;
        }}
        {...(mayManage ? { onCreate: () => setDialog("create") } : {})}
        onClose={() => setDialog(null)}
      />
      {dialog === "edit" || dialog === "create" ? (
        <KanbanViewDialog
          module={module}
          linkField={linkField}
          {...(dialog === "edit" && view ? { view } : {})}
          onSaved={(saved) => {
            if (dialog === "create") select(saved.id);
            setDialog(null);
          }}
          onCancel={() => setDialog(null)}
        />
      ) : null}
    </>
  );
}
