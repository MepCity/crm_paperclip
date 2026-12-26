import type { CustomizationField } from "@crm/core/customization";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import type { SetChoice } from "../global-sets/set-draft";
import { FieldDialog } from "./field-dialog";
import { type FieldDraft, withGlobalSet } from "./field-draft";
import { type FieldUse, loadFieldUses } from "./fields-api";
import { type FieldEditorData, FieldUsesDialog } from "./fields-editor";

export function LayoutProperties({
  orgSlug,
  module,
  initial,
  id,
  data,
  fields,
  onApply,
  onClose,
  historyOnly,
}: {
  orgSlug: string;
  module: string;
  initial: FieldDraft;
  id: string;
  data: FieldEditorData;
  fields: CustomizationField[];
  onApply: (draft: FieldDraft, setName?: string) => void;
  onClose: () => void;
  historyOnly?: boolean;
}) {
  const [draft, setDraft] = useState(initial);
  const [failure, setFailure] = useState<{ stale: boolean; message: string } | null>(null);

  function chooseSet(set: SetChoice | undefined) {
    setFailure(null);
    const next = withGlobalSet(draft, set);
    const { field } = draft;
    const stored = data.fields.find((candidate) => candidate.id === id);
    if (!set || !field || !stored || set.id === stored.globalSet) {
      setDraft(next);
      return;
    }
    setDraft({ ...next, join: null });
    void import("../global-sets/actions")
      .then(({ loadJoinImpact }) => loadJoinImpact(orgSlug, module, id, set.id))
      .then(({ data, error }) => {
        setDraft((current) =>
          current.globalSet === set.id ? { ...current, join: data ?? undefined } : current,
        );
        if (error) setFailure({ stale: false, message: error });
      })
      .catch(() => setFailure({ stale: false, message: "" }));
  }

  return (
    <FieldDialog
      module={module}
      draft={draft}
      onChange={setDraft}
      fields={fields.filter((field) => field.id !== id)}
      related={data.related}
      users={data.users}
      sets={data.sets}
      health={data.health}
      layout={data.layout}
      busy={false}
      failure={failure}
      fixedKind
      historyOnly={historyOnly}
      applyDraft
      onSave={() => onApply(draft)}
      onChooseSet={chooseSet}
      onSaveAsSet={
        draft.field && data.fields.some((field) => field.id === id)
          ? (name) => onApply(draft, name)
          : undefined
      }
      onRefresh={() => setFailure(null)}
      onClose={onClose}
    />
  );
}

export function useLayoutRemoval(orgSlug: string, module: string) {
  const [pending, setPending] = useState<{
    field: CustomizationField;
    uses?: readonly FieldUse[] | null;
  } | null>(null);

  return {
    pending,
    close: () => setPending(null),
    ask: (field: CustomizationField, stored: boolean) => {
      setPending({ field, uses: stored ? undefined : [] });
      if (!stored) return;
      void loadFieldUses(orgSlug, module, field.id).then((uses) =>
        setPending((current) => (current?.field === field ? { field, uses } : current)),
      );
    },
  };
}

export function LayoutRemoval({
  pending,
  label,
  close,
  confirm,
}: {
  pending: NonNullable<ReturnType<typeof useLayoutRemoval>["pending"]>;
  label: string;
  close: () => void;
  confirm: () => void;
}) {
  const t = useUiTranslations();
  if (pending.uses?.length)
    return <FieldUsesDialog field={label} uses={pending.uses} onClose={close} />;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={t("settings.fieldEditor.deleteTitle", { field: label })}
      message={t(
        pending.uses === undefined
          ? "settings.fieldEditor.usesChecking"
          : pending.field.historyTracking?.enabled
            ? "settings.fieldEditor.historyDeleteMessage"
            : "settings.fieldEditor.deleteMessage",
      )}
      confirmLabel={t("settings.fieldEditor.deleteConfirm")}
      cancelLabel={t("common.actions.cancel")}
      tone="danger"
      busy={pending.uses === undefined}
      onConfirm={confirm}
    />
  );
}
