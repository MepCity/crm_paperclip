"use client";

import type { CustomizationField, LayoutDefinition } from "@crm/core/customization";
import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { useFormat } from "@/lib/format-context";
import { FieldDialog } from "./field-dialog";
import {
  changesOf,
  draftOf,
  type FieldDraft,
  fieldOf,
  newDraft,
  type RelatedModule,
} from "./field-draft";
import {
  fieldSections,
  sectionOf,
  sendFieldCommand,
  withFieldPlaced,
  withFieldRemoved,
} from "./fields-api";
import { type FieldRow, typeLabel } from "./fields-model";

export type FieldEditorData = {
  revision: string;
  layout: LayoutDefinition;
  /** Every field in use, with all its properties. */
  fields: CustomizationField[];
  /** Deleted fields; the records still hold their values. */
  retired: CustomizationField[];
  /** Modules a rollup summary can add up; none where the module has no rollups. */
  related?: RelatedModule[];
  users?: readonly ValueUser[];
};

type Failure = { message: string; stale: boolean };

const button = "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted";

/**
 * The commands behind the field dialog, for the field list and the layout editor. A layout being
 * edited (`draftLayout`) is stored with every field command, so its unsaved moves are kept.
 */
export function useFieldDialog(
  orgSlug: string,
  module: string,
  data: FieldEditorData,
  draftLayout?: { onSaved: () => void },
) {
  const { timeZone } = useFormat();
  const router = useRouter();
  const [draft, setDraft] = useState<FieldDraft | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [sending, setSending] = useState(false);
  // Until the new definition is here, another command would carry the old revision.
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());
  const busy = sending || refreshing;

  async function send(
    method: "POST" | "PATCH" | "DELETE",
    resource: "fields" | "layouts",
    command: Record<string, unknown>,
  ): Promise<Failure | null> {
    setSending(true);
    const result = await sendFieldCommand(
      orgSlug,
      module,
      method,
      resource,
      data.revision,
      command,
    );
    setSending(false);
    const failed = result.ok ? null : { message: result.message, stale: result.stale };
    setFailure(failed);
    if (!failed) {
      draftLayout?.onSaved();
      refresh();
    }
    return failed;
  }

  const layoutFor = (id: string, section: string) =>
    section ? withFieldPlaced(data.layout, id, section) : withFieldRemoved(data.layout, id);

  async function save() {
    if (!draft) return;
    const { field } = draft;
    const renumber = draft.renumber ? { renumber: true } : {};
    if (!field) {
      const names = [...data.fields, ...data.retired].map((f) => f.apiName);
      const added = fieldOf(draft, names);
      const layout =
        draft.section || draftLayout ? { layout: layoutFor(added.apiName, draft.section) } : {};
      if (
        !(await send("POST", "fields", {
          type: "field.create",
          field: added,
          ...renumber,
          ...layout,
        }))
      )
        setDraft(null);
      return;
    }
    const properties = changesOf(draft, field);
    const moved = draft.section !== sectionOf(data.layout, field.id);
    const layout = moved || draftLayout ? { layout: layoutFor(field.id, draft.section) } : {};
    const failed =
      Object.keys(properties).length || draft.renumber
        ? await send("PATCH", "fields", {
            type: "field.patch",
            fieldId: field.id,
            properties,
            ...renumber,
            ...layout,
          })
        : moved
          ? await send("PATCH", "layouts", { type: "layout.patch", ...layout })
          : null;
    if (!failed) setDraft(null);
  }

  const open = (next: FieldDraft) => {
    setFailure(null);
    setDraft(next);
  };
  return {
    busy,
    /** A failure of a command sent outside the dialog. */
    failure: draft ? null : failure,
    clear: () => setFailure(null),
    send,
    add: (section = fieldSections(data.layout)[0]?.id ?? "") => open(newDraft(section, "Accounts")),
    edit: (field: CustomizationField) =>
      open(draftOf(field, sectionOf(data.layout, field.id), timeZone)),
    dialog: draft ? (
      <FieldDialog
        module={module}
        draft={draft}
        onChange={setDraft}
        fields={data.fields}
        related={data.related}
        users={data.users}
        layout={data.layout}
        busy={busy}
        failure={failure}
        onSave={save}
        onRefresh={() => {
          setFailure(null);
          refresh();
        }}
        onClose={() => {
          setFailure(null);
          setDraft(null);
        }}
      />
    ) : null,
  };
}

export function useFieldEditor(orgSlug: string, module: string, data: FieldEditorData) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const display = useMetadataDisplayAdapter();
  const editor = useFieldDialog(orgSlug, module, data);
  const [deleting, setDeleting] = useState<CustomizationField | null>(null);
  const text = (key: string, values?: Record<string, string>) =>
    t(`settings.fieldEditor.${key}` as MessageKey, values);
  const reason = ({ stale, message }: Failure) =>
    stale ? text("errors.stale") : message || text("errors.save");

  const toolbar: ReactNode = (
    <button
      type="button"
      onClick={() => editor.add()}
      className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-text"
    >
      {copy("Create and Edit Fields")}
    </button>
  );

  function actions(row: FieldRow): ReactNode {
    const field = data.fields.find((candidate) => candidate.id === row.id);
    if (!field) return null;
    const name = row.label;
    const placed = Boolean(sectionOf(data.layout, field.id));
    return (
      <div className="flex gap-2">
        <button
          type="button"
          className={button}
          aria-label={text("editField", { field: name })}
          onClick={() => editor.edit(field)}
        >
          {t("common.actions.edit")}
        </button>
        <button
          type="button"
          className={button}
          disabled={editor.busy}
          aria-label={text(placed ? "hideField" : "showField", { field: name })}
          onClick={() =>
            editor.send("PATCH", "layouts", {
              type: "layout.patch",
              layout: placed
                ? withFieldRemoved(data.layout, field.id)
                : withFieldPlaced(data.layout, field.id),
            })
          }
        >
          {text(placed ? "hide" : "show")}
        </button>
        {row.custom ? (
          <button
            type="button"
            className={button}
            disabled={editor.busy}
            aria-label={text("deleteField", { field: name })}
            onClick={() => {
              editor.clear();
              setDeleting(field);
            }}
          >
            {text("delete")}
          </button>
        ) : null}
      </div>
    );
  }

  const banner: ReactNode =
    editor.failure && !deleting ? (
      <p role="alert" className="mb-3 rounded-md border border-border px-3 py-2 text-sm text-text">
        {reason(editor.failure)}
      </p>
    ) : null;

  const retired: ReactNode = data.retired.length ? (
    <section className="mt-6" aria-label={text("deleted")}>
      <h2 className="text-sm font-semibold text-text">{text("deleted")}</h2>
      <p className="mb-2 text-sm text-text-muted">{text("deletedHelp")}</p>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {data.retired.map((field) => (
          <li key={field.id} className="flex items-center justify-between px-4 py-3 text-sm">
            <span>
              {field.label} <span className="text-text-muted">· {copy(typeLabel(field))}</span>
            </span>
            <button
              type="button"
              className={button}
              disabled={editor.busy}
              aria-label={text("restoreField", { field: field.label })}
              onClick={() =>
                editor.send("PATCH", "fields", {
                  type: "field.restore",
                  fieldId: field.id,
                  layout: withFieldPlaced(data.layout, field.id),
                })
              }
            >
              {text("restore")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  ) : null;

  const dialog: ReactNode = (
    <>
      {editor.dialog}
      <ConfirmDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => {
          if (open) return;
          editor.clear();
          setDeleting(null);
        }}
        title={text("deleteTitle", {
          field: deleting ? display.getFieldLabel(module, deleting) : "",
        })}
        message={`${text("deleteMessage")} ${text("deleteUsed")}`}
        confirmLabel={text("deleteConfirm")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={editor.busy}
        errorMessage={deleting && editor.failure ? reason(editor.failure) : null}
        onConfirm={async () => {
          if (!deleting) return;
          const failed = await editor.send("DELETE", "fields", {
            type: "field.retire",
            fieldId: deleting.id,
            layout: withFieldRemoved(data.layout, deleting.id),
          });
          // The dialog stays open with the reason.
          if (failed) throw new Error(failed.message);
        }}
      />
    </>
  );

  return { toolbar, actions, banner, retired, dialog };
}
