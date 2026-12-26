"use client";

import type { CustomizationField, LayoutDefinition } from "@crm/core/customization";
import { addressPartNames, isAddress } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useState, useTransition } from "react";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { ActionState } from "@/lib/action";
import { useFormat } from "@/lib/format-context";
import type { SetChoice } from "../global-sets/set-draft";
import { FieldDialog } from "./field-dialog";
import {
  changesOf,
  draftOf,
  type FieldDraft,
  fieldOf,
  newDraft,
  type RelatedModule,
  withGlobalSet,
} from "./field-draft";
import {
  type FieldUse,
  fieldSections,
  loadFieldUses,
  sectionOf,
  sendFieldCommand,
  withFieldPlaced,
  withFieldRemoved,
} from "./fields-api";
import { type FieldRow, typeLabel } from "./fields-model";

export type FieldEditorData = {
  /** Ids of fields whose app is not installed; no list shows them. */
  closed?: readonly string[];
  revision: string;
  layout: LayoutDefinition;
  /** Every field in use, with all its properties. */
  fields: CustomizationField[];
  /** Deleted fields; the records still hold their values. */
  retired: CustomizationField[];
  /** Modules a rollup summary can add up; none where the module has no rollups. */
  related?: RelatedModule[];
  users?: readonly ValueUser[];
  /** The global sets a pick list can take its values from. */
  sets?: readonly SetChoice[];
  /** Fields can be marked as health data; the marks stay while the settings are off. */
  health?: boolean;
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
      const names = [...data.fields, ...data.retired].flatMap((field) => [
        field.apiName,
        ...(isAddress(field) ? addressPartNames(field.apiName) : []),
      ]);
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
            ...(Object.values(draft.replace).some(Boolean)
              ? {
                  replaceValues: Object.fromEntries(
                    Object.entries(draft.replace).filter(([, value]) => value),
                  ),
                }
              : {}),
            ...renumber,
            ...layout,
          })
        : moved
          ? await send("PATCH", "layouts", { type: "layout.patch", ...layout })
          : null;
    if (!failed) setDraft(null);
  }

  function chooseSet(set: SetChoice | undefined) {
    if (!draft) return;
    setFailure(null);
    const next = withGlobalSet(draft, set);
    const { field } = draft;
    if (!set || !field || set.id === field.globalSet) return setDraft(next);
    setDraft({ ...next, join: null });
    // The answer belongs to the set that is still chosen when it comes.
    const settle = (join: FieldDraft["join"]) =>
      setDraft((now) =>
        now?.field === field && now.globalSet === set.id ? { ...now, join } : now,
      );
    const failed = (message = "") => {
      settle(undefined);
      setFailure({ message, stale: false });
    };
    void import("../global-sets/actions")
      .then(({ loadJoinImpact }) => loadJoinImpact(orgSlug, module, field.id, set.id))
      .then(({ data, error }) => (data ? settle(data) : failed(error)))
      .catch(() => failed());
  }

  async function saveAsSet(name: string) {
    const field = draft?.field;
    if (!field) return;
    setSending(true);
    const state = await import("../global-sets/actions")
      .then(({ createSetFromField }) =>
        createSetFromField(orgSlug, module, field.id, data.revision, name),
      )
      .catch((): ActionState => ({ status: "error", message: "" }));
    setSending(false);
    if (state.status === "error") return setFailure({ message: state.message, stale: false });
    setFailure(null);
    setDraft(null);
    refresh();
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
        sets={data.sets}
        onChooseSet={chooseSet}
        onSaveAsSet={saveAsSet}
        health={data.health}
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

/** A field that something uses stays; the person sees where it has to go first. */
function FieldUsesDialog({
  field,
  uses,
  onClose,
}: {
  field: string;
  uses: readonly FieldUse[];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const titleId = useId();
  const text = (key: string, values?: Record<string, string>) =>
    t(`settings.fieldEditor.${key}` as MessageKey, values);
  const shown = ({ name, module }: FieldUse) =>
    [module && display.getModulePlural(module), name].filter(Boolean).join(": ");
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "32rem", maxWidth: "100vw" }}
      aria-labelledby={titleId}
    >
      <div className="flex max-h-[80vh] flex-col gap-3 p-5 text-sm text-text">
        <h2 id={titleId} className="text-base font-semibold">
          {text("usesTitle", { field })}
        </h2>
        <p>{text("usesMessage")}</p>
        <dl className="min-h-0 overflow-y-auto">
          {[...new Set(uses.map(({ kind }) => kind))].map((kind) => (
            <div key={kind} className="mb-2">
              <dt className="font-semibold">{text(`uses.${kind}`)}</dt>
              {uses
                .filter((use) => use.kind === kind && shown(use))
                .map((use) => (
                  <dd key={shown(use)} className="ml-4 break-words">
                    {shown(use)}
                  </dd>
                ))}
            </div>
          ))}
        </dl>
        <div className="flex justify-end">
          <button type="button" className={button} onClick={onClose}>
            {text("usesClose")}
          </button>
        </div>
      </div>
    </TopAlignedModal>
  );
}

export function useFieldEditor(orgSlug: string, module: string, data: FieldEditorData) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const display = useMetadataDisplayAdapter();
  const editor = useFieldDialog(orgSlug, module, data);
  const [deleting, setDeleting] = useState<CustomizationField | null>(null);
  const [answer, setAnswer] = useState<{ fieldId: string; uses: FieldUse[] | null }>();
  /** Undefined until the server has answered; null when it could not: it is asked again on delete. */
  const uses = answer && answer.fieldId === deleting?.id ? answer.uses : undefined;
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
              setAnswer(undefined);
              void loadFieldUses(orgSlug, module, field.id).then((found) =>
                setAnswer({ fieldId: field.id, uses: found }),
              );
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
      {deleting && uses?.length ? (
        <FieldUsesDialog
          field={display.getFieldLabel(module, deleting)}
          uses={uses}
          onClose={() => setDeleting(null)}
        />
      ) : null}
      <ConfirmDialog
        isOpen={deleting !== null && !uses?.length}
        onOpenChange={(open) => {
          if (open) return;
          editor.clear();
          setDeleting(null);
        }}
        title={text("deleteTitle", {
          field: deleting ? display.getFieldLabel(module, deleting) : "",
        })}
        message={uses === undefined ? text("usesChecking") : text("deleteMessage")}
        confirmLabel={text("deleteConfirm")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={editor.busy || uses === undefined}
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
