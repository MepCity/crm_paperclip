"use client";

import {
  neededAction,
  switchableActions,
  TEAM_CHILD_ACTIONS,
  TEAM_PROFILES,
  TEAM_RECORD_ACTIONS,
  type TeamAction,
  type TeamFieldAccess,
  type TeamProfile,
  type TeamProfileSettings,
  type TeamProfiles,
} from "@crm/core/access/team-model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass } from "@/modules/automation-rules/controls";
import { problemsOf } from "@/modules/home-pages/share-dialog";
import { ModuleFrame } from "@/modules/settings-modules/module-frame";
import { updateTeamProfile } from "./actions";

const GROUPS: readonly { id: string; actions: readonly TeamAction[] }[] = [
  { id: "records", actions: TEAM_RECORD_ACTIONS },
  { id: "notes", actions: TEAM_CHILD_ACTIONS.filter((action) => action.startsWith("notes")) },
  {
    id: "attachments",
    actions: TEAM_CHILD_ACTIONS.filter((action) => action.startsWith("attachments")),
  },
];

export interface ProfileField {
  apiName: string;
  label: string;
  custom?: boolean | undefined;
  /** Can be neither hidden nor made read only. */
  required: boolean;
  /** Written by the system, so it cannot be hidden. */
  managed: boolean;
}

/** What each profile of one team module may do, and which fields it reads. */
export function TeamProfilesScreen({
  orgSlug,
  module,
  revision: storedRevision,
  profiles: stored,
  fields,
}: {
  orgSlug: string;
  module: string;
  revision: number;
  profiles: TeamProfiles;
  fields: readonly ProfileField[];
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const router = useRouter();
  const text = (key: string) => t(`teamModules.profiles.${key}` as MessageKey);
  const [{ revision, profiles }, setStored] = useState({
    revision: storedRevision,
    profiles: stored,
  });
  const [profile, setProfile] = useState<TeamProfile>("manager");
  const [draft, setDraft] = useState<TeamProfileSettings>(stored.manager);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const free = new Set(switchableActions(profile));

  function open(next: TeamProfile, from = profiles) {
    setProfile(next);
    setDraft(from[next]);
    keep(from[next]);
    setProblems([]);
  }
  function toggle(action: TeamAction, on: boolean) {
    const actions = new Set(draft.actions);
    if (on) {
      actions.add(action);
      const needed = neededAction(action);
      if (needed) actions.add(needed);
    } else {
      actions.delete(action);
      for (const other of actions) if (neededAction(other) === action) actions.delete(other);
    }
    setDraft({ ...draft, actions: [...actions] });
  }
  function restrict(name: string, access: TeamFieldAccess | "") {
    const { [name]: _gone, ...rest } = draft.fields;
    setDraft({ ...draft, fields: access ? { ...rest, [name]: access } : rest });
  }
  async function save() {
    setBusy(true);
    setProblems([]);
    const result = await updateTeamProfile(orgSlug, module, revision, profile, draft).catch(
      () => null,
    );
    setBusy(false);
    if (!result?.ok)
      return setProblems(
        result?.error.status === "error" ? problemsOf(result.error) : [t("common.error")],
      );
    setStored(result.value);
    open(profile, result.value.profiles);
    toast({ variant: "success", title: text("saved") });
    router.refresh();
  }

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="profiles">
      <div className="space-y-6 p-6" data-team-profiles={profile}>
        <p className="max-w-3xl text-sm text-text-muted">{text("help")}</p>
        <fieldset disabled={busy}>
          <legend className="pb-2 text-sm font-semibold text-text">{text("choose")}</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {TEAM_PROFILES.map((id) => (
              <label key={id} className="flex items-center gap-2 text-sm text-text">
                <input
                  type="radio"
                  name="team-profile"
                  checked={profile === id}
                  disabled={changed && profile !== id}
                  onChange={() => open(id)}
                />
                {text(`names.${id}`)}
              </label>
            ))}
          </div>
          <p className="pt-2 text-sm text-text-muted">
            {changed ? text("leave") : text(`about.${profile}`)}
          </p>
        </fieldset>
        {problems.length > 0 && (
          <ul role="alert" className="text-sm text-danger">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        <section aria-label={text("actions")} className="space-y-4">
          <h2 className="text-lg font-semibold text-text">{text("actions")}</h2>
          {GROUPS.map(({ id, actions }) => {
            // An action that is no choice shows only where the profile has it.
            const shown = actions.filter(
              (action) => free.has(action) || draft.actions.includes(action),
            );
            if (!shown.length) return null;
            return (
              <fieldset key={id}>
                <legend className="text-sm font-semibold text-text">{text(`groups.${id}`)}</legend>
                {id === "notes" && <p className="text-sm text-text-muted">{text("childHelp")}</p>}
                <div className="grid gap-2 pt-2 sm:grid-cols-2 lg:grid-cols-3">
                  {shown.map((action) => (
                    <label key={action} className="flex items-center gap-2 text-sm text-text">
                      <input
                        type="checkbox"
                        disabled={busy || !free.has(action)}
                        checked={draft.actions.includes(action)}
                        onChange={(event) => toggle(action, event.target.checked)}
                      />
                      {text(`action.${action}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
        </section>
        <section aria-label={text("fields")} className="space-y-3">
          <h2 className="text-lg font-semibold text-text">{text("fields")}</h2>
          {profile === "administrator" ? (
            <p className="text-sm text-text-muted">{text("fieldsAdministrator")}</p>
          ) : (
            <table className="w-full max-w-2xl text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="py-2 font-semibold text-text">
                    {text("field")}
                  </th>
                  <th scope="col" className="py-2 font-semibold text-text">
                    {text("accessHead")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {fields
                  .map((field) => ({ ...field, label: display.getFieldLabel(module, field) }))
                  .map(({ apiName, label, required, managed }) => (
                    <tr key={apiName} className="border-b border-border last:border-0">
                      <td className="py-2 text-text">{label}</td>
                      <td className="py-2">
                        {required ? (
                          <span className="text-text-muted">{text("requiredField")}</span>
                        ) : (
                          <select
                            className={controlClass}
                            aria-label={t("teamModules.profiles.access", { field: label })}
                            disabled={busy}
                            value={draft.fields[apiName] ?? ""}
                            onChange={(event) =>
                              restrict(apiName, event.target.value as TeamFieldAccess | "")
                            }
                          >
                            <option value="">{text("readWrite")}</option>
                            <option value="read_only">{text("readOnly")}</option>
                            {!managed && <option value="hidden">{text("hidden")}</option>}
                          </select>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </section>
        <div className="flex gap-3">
          <Button isDisabled={busy || !changed} onPress={() => void save()}>
            {t("common.actions.save")}
          </Button>
          <Button variant="secondary" isDisabled={busy || !changed} onPress={() => open(profile)}>
            {text("discard")}
          </Button>
        </div>
      </div>
      {unsaved.dialog}
    </ModuleFrame>
  );
}
