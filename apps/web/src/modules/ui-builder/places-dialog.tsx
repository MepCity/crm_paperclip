"use client";

import {
  type ComponentPlace,
  type ComponentPlaceInput,
  type ComponentVariable,
  missingArguments,
  UI_COMPONENT_LIMITS,
  WEB_TAB_FOLDERS,
} from "@crm/core/ui-components/model";
import type { WebTabFolder } from "@crm/core/web-tabs/model";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Failure, Result } from "@/modules/functions/result";
import { loadPlaceFields, type PlaceField, placeComponent, removeComponentPlace } from "./actions";
import { ArgumentsEditor } from "./arguments-editor";
import { FAILED, Refusal } from "./refusal";
import type { Named } from "./types";

/** Where the component opens from, and for whom. Changes count at once, without publishing. */
export function PlacesDialog({
  orgSlug,
  id,
  name,
  variables,
  places: first,
  profiles,
  modules,
  onChanged,
  onClose,
}: {
  orgSlug: string;
  id: string;
  name: string;
  /** Those of the published version; null while nothing has been published. */
  variables: readonly ComponentVariable[] | null;
  places: readonly ComponentPlace[];
  profiles: readonly Named[];
  modules: readonly { id: string; label: string }[];
  onChanged: (places: readonly ComponentPlace[]) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [places, setPlaces] = useState(first);
  const fresh = (): ComponentPlaceInput => ({
    ...{ kind: "record", target: "Leads", title: name.slice(0, UI_COMPONENT_LIMITS.title) },
    ...{ arguments: {}, profileIds: profiles.map((profile) => profile.id) },
  });
  const [draft, setDraft] = useState<ComponentPlaceInput>(fresh);
  const [fields, setFields] = useState<readonly PlaceField[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const module = draft.kind === "record" ? draft.target : null;
  useEffect(() => {
    if (!module) return setFields([]);
    let live = true;
    loadPlaceFields(orgSlug, module).then(
      (result) => live && setFields(result.ok ? result.value : []),
      () => live && setFields([]),
    );
    return () => {
      live = false;
    };
  }, [orgSlug, module]);
  const folderName = (folder: WebTabFolder) =>
    t(folder === "root" ? "webTabs.folders.root" : `shell.${folder}`);
  const targetName = ({ kind, target }: ComponentPlaceInput) =>
    kind === "record" ? display.getModulePlural(target) : folderName(target as WebTabFolder);
  const run = async (work: () => Promise<Result<ComponentPlace[]>>, done: string) => {
    setBusy(true);
    setFailure(null);
    setMessage("");
    const result = await work().catch(() => FAILED);
    setBusy(false);
    if (!result.ok) return setFailure(result);
    setPlaces(result.value);
    onChanged(result.value);
    setMessage(done);
  };
  const choices = [
    { apiName: "id", label: t("customActions.recordId") },
    ...fields.map((field) => ({
      apiName: field.apiName,
      label: field.custom || !module ? field.label : display.getFieldLabel(module, field),
    })),
  ];
  const profileNames = (ids: readonly string[]) =>
    profiles
      .filter((profile) => ids.includes(profile.id))
      .map((profile) => accessName(profile.name, t))
      .join(", ") || t("uiBuilder.places.administrators");
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="component-places-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(680px, 95vw)" }}
    >
      <div className="space-y-4 p-6 text-left">
        <h2 id="component-places-title" className="text-xl font-semibold text-text">
          {t("uiBuilder.places.title")}
        </h2>
        <p className="text-sm text-text-muted">{t("uiBuilder.places.hint")}</p>
        <Refusal failure={failure} />
        <p role="status" className="text-sm text-text">
          {message}
        </p>
        {places.length ? (
          <ul className="divide-y divide-border rounded-md border border-border">
            {places.map((place) => (
              <li key={place.id} className="flex items-center gap-3 p-3 text-md text-text">
                <span className="min-w-0 flex-1">
                  <strong className="font-semibold">{place.title}</strong>
                  <span className="block text-sm text-text-muted">
                    {t(`uiBuilder.places.kinds.${place.kind}`)}: {targetName(place)} ·{" "}
                    {profileNames(place.profileIds)}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  isDisabled={busy}
                  aria-label={t("uiBuilder.places.removeNamed", { name: place.title })}
                  onPress={() =>
                    void run(
                      () => removeComponentPlace(orgSlug, id, place.id),
                      t("uiBuilder.places.removed", { name: place.title }),
                    )
                  }
                >
                  {t("uiBuilder.places.remove")}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-md text-text">{t("uiBuilder.places.none")}</p>
        )}
        {variables === null ? (
          <p className="text-md text-text">{t("uiBuilder.places.publishFirst")}</p>
        ) : (
          <form
            className="space-y-4 border-t border-border pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              void run(
                () => placeComponent(orgSlug, id, draft),
                t("uiBuilder.places.added", { name: draft.title }),
              );
            }}
          >
            <h3 className="text-md font-semibold text-text">{t("uiBuilder.places.add")}</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Choice
                label={t("uiBuilder.places.where")}
                value={draft.kind}
                options={(["record", "tab"] as const).map((kind) => ({
                  ...{ id: kind, label: t(`uiBuilder.places.kinds.${kind}`) },
                }))}
                onChange={(kind) =>
                  setDraft({
                    ...draft,
                    ...{ kind, arguments: {}, target: kind === "tab" ? "root" : "Leads" },
                  } as ComponentPlaceInput)
                }
              />
              <Choice
                label={t(
                  draft.kind === "tab" ? "uiBuilder.places.folder" : "uiBuilder.element.module",
                )}
                value={draft.target}
                options={
                  draft.kind === "tab"
                    ? WEB_TAB_FOLDERS.map((folder) => ({ id: folder, label: folderName(folder) }))
                    : modules
                }
                onChange={(target) =>
                  setDraft({ ...draft, target, arguments: {} } as ComponentPlaceInput)
                }
              />
            </div>
            <Labeled label={`${t("uiBuilder.places.name")} *`}>
              <input
                required
                className={controlClass}
                maxLength={UI_COMPONENT_LIMITS.title}
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
            </Labeled>
            <ArgumentsEditor
              variables={variables}
              fields={draft.kind === "record" ? choices : []}
              value={draft.arguments}
              onChange={(value) => setDraft({ ...draft, arguments: value })}
            />
            <fieldset className="space-y-1 text-md text-text">
              <legend className="mb-1 text-sm text-text-muted">
                {t("uiBuilder.places.profiles")}
              </legend>
              {profiles.map((profile) => (
                <label key={profile.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.profileIds.includes(profile.id)}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        profileIds: event.target.checked
                          ? [...draft.profileIds, profile.id]
                          : draft.profileIds.filter((other) => other !== profile.id),
                      })
                    }
                  />
                  {accessName(profile.name, t)}
                </label>
              ))}
            </fieldset>
            <Button
              type="submit"
              isDisabled={
                busy ||
                !draft.title.trim() ||
                missingArguments(variables, draft.arguments).length > 0
              }
            >
              {t("uiBuilder.places.put")}
            </Button>
          </form>
        )}
        <div className="flex justify-end">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.close")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
