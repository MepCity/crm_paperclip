"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DateField } from "@/components/records/form/field-input";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { PersonalSettings, PersonalSettingsActions, ProfileField } from "./port";
import { addressRows, personRows } from "./profile-rows";

/** Edits the person's own names, contact details and address. */
export function ProfileEditor({
  profile,
  onSave,
  onClose,
}: {
  profile: PersonalSettings["profile"];
  onSave: PersonalSettingsActions["saveProfile"];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const router = useRouter();
  const [draft, setDraft] = useState(profile);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [changed] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const set = (field: ProfileField, value: string) => setDraft({ ...draft, [field]: value });

  async function save() {
    setPending(true);
    setMessage(null);
    setErrors({});
    const result = await onSave(draft).catch(() => null);
    setPending(false);
    if (result?.status === "success") {
      await unsaved.settle();
      router.refresh();
      onClose();
      return;
    }
    setErrors((result?.status === "error" && result.fieldErrors) || {});
    setMessage(
      result?.status === "error" ? result.message : t("settings.personal.profileSaveError"),
    );
  }

  const fields = (title: string, rows: typeof personRows) => (
    <fieldset className="grid max-w-4xl grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
      <legend className="mb-3 text-sm font-semibold">{title}</legend>
      {rows.map(({ field, name }) => {
        const common = {
          label: t(name),
          isDisabled: pending,
          isInvalid: Boolean(errors[field]),
          errorMessage: errors[field]?.[0],
        };
        return field === "birthDate" ? (
          <DateField
            key={field}
            {...common}
            value={draft.birthDate}
            onModelChange={(value) => set(field, value ?? "")}
          />
        ) : (
          <TextField
            key={field}
            {...common}
            isRequired={field === "lastName"}
            validationBehavior="aria"
            value={draft[field]}
            onChange={(value) => set(field, value)}
          />
        );
      })}
    </fieldset>
  );
  return (
    <form
      className="flex flex-col gap-6 px-6 py-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {unsaved.dialog}
      {fields(copy("User Information"), personRows)}
      {fields(copy("Address Information"), addressRows)}
      {message && <p role="alert">{message}</p>}
      <div className="flex gap-2">
        <Button type="submit" isPending={pending}>
          {t("common.actions.save")}
        </Button>
        <Button variant="secondary" isDisabled={pending} onPress={() => leaveOpenForms(onClose)}>
          {t("common.actions.cancel")}
        </Button>
      </div>
    </form>
  );
}
