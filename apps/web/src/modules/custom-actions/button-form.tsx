"use client";

import type { ButtonPlace, CustomButton, CustomButtonInput } from "@crm/core/custom-actions";
import {
  LAYOUT_PLACES,
  MAX_BUTTON_NAME,
  MAX_BUTTON_RECORDS,
  RECORD_PLACES,
} from "@crm/core/custom-actions/limits";
import { missingArguments } from "@crm/core/ui-components/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { ModuleFrame } from "@/modules/settings-modules/module-frame";
import { ArgumentsEditor } from "@/modules/ui-builder/arguments-editor";
import { AddressField } from "./address-field";
import { ButtonFunction, fittingArguments } from "./button-function";
import { buttonsPath } from "./buttons-screen";
import { EncodingChoice, Labelled, livingProfiles, ProfileChoice } from "./form-parts";
import type { ButtonSettingsData, SaveButton } from "./port";
import { useRelatedListChoices } from "./related-list-choices";
import { useActionForm } from "./use-action-form";

const ACTIONS = [
  "function",
  "widget",
  "component",
  "url",
  "webTab",
  "clientScript",
  "kiosk",
  "prompt",
] as const;
/** The others exist in the list only: nothing here can start them from a button. */
const WORKING: readonly string[] = [
  "component",
  "url",
  "webTab",
  "function",
  "kiosk",
] satisfies CustomButtonInput["action"][];
const PAGES = ["record", "list", "related", "wizard"] as const;
type Page = (typeof PAGES)[number];
/** Places of a page to choose from; a related list has only one. */
const PLACES: Partial<Record<Page, readonly ButtonPlace[]>> = {
  record: ["create", "edit", "details"],
  list: ["list", "row", "mass"],
};
const pageOf = (place: ButtonPlace): Page =>
  place === "related" ? "related" : LAYOUT_PLACES.includes(place) ? "record" : "list";

/** The form of one button; every step appears once the one before it is answered. */
export function ButtonForm({
  orgSlug,
  module,
  data,
  button,
  start,
  save,
}: {
  orgSlug: string;
  module: string;
  data: ButtonSettingsData;
  button: CustomButton | null;
  /** Where a new button goes, when the page that asked for it knows. */
  start?: ButtonPlace;
  save: SaveButton;
}) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const router = useRouter();
  const form = useActionForm();
  const relatedLists = useRelatedListChoices(module);
  const display = useMetadataDisplayAdapter();
  const argumentFields = [
    { apiName: "id", label: t("customActions.recordId") },
    ...data.fields.map((field) => ({
      apiName: field.apiName,
      label: field.custom ? field.label : display.getFieldLabel(module, field),
    })),
  ];
  const [withDescription, setWithDescription] = useState(Boolean(button?.description));
  const [action, setAction] = useState<CustomButtonInput["action"] | null>(button?.action ?? null);
  const [page, setPage] = useState<Page | null>(button ? pageOf(button.place) : null);
  const [place, setPlace] = useState<ButtonPlace | null>(button?.place ?? null);
  const [input, setInput] = useState<Omit<CustomButtonInput, "action" | "place">>(() => ({
    name: button?.name ?? "",
    description: button?.description ?? "",
    url: button?.url ?? "",
    // A tab deleted since then has to be chosen anew.
    webTabId: data.webTabs.some(({ id }) => id === button?.webTabId)
      ? (button?.webTabId ?? null)
      : null,
    functionId:
      !data.functions || data.functions.some(({ id }) => id === button?.functionId)
        ? (button?.functionId ?? null)
        : null,
    functionArguments: button?.functionArguments ?? [],
    kioskId: button?.kioskId ?? null,
    componentId: data.components.some(({ id }) => id === button?.componentId)
      ? (button?.componentId ?? null)
      : null,
    componentArguments: button?.componentArguments ?? {},
    encoding: button?.encoding ?? "UTF-8",
    layoutIds: (button?.layoutIds ?? []).filter((id) => data.layouts.some((l) => l.id === id)),
    relatedList: button?.relatedList ?? null,
    profileIds: livingProfiles(data, button?.profileIds ?? []).map(({ id }) => id),
  }));
  const change = (next: Partial<typeof input>) => setInput((now) => ({ ...now, ...next }));
  const [changed] = useChanged({ action, page, place, input });
  const unsaved = useUnsavedChanges(changed);
  const onLayout = place !== null && LAYOUT_PLACES.includes(place);
  const component = data.components.find(({ id }) => id === input.componentId);
  // A kiosk with a module opens on one of its records.
  const kiosks = data.kiosks.filter(
    (kiosk) => !kiosk.module || (place !== null && RECORD_PLACES.includes(place)),
  );
  const target = {
    url: input.url.trim(),
    webTab: input.webTabId,
    function: input.functionId,
    kiosk: kiosks.some(({ id }) => id === input.kioskId),
    component:
      component && !missingArguments(component.variables, input.componentArguments ?? {}).length,
  };
  const complete = Boolean(
    action &&
      place &&
      input.name.trim() &&
      target[action] &&
      input.profileIds.length &&
      (!onLayout || input.layoutIds.length) &&
      (place !== "related" || input.relatedList),
  );
  const back = () => router.push(buttonsPath(orgSlug, module));

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="buttons">
      <form
        className="max-w-3xl space-y-6"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!complete || !action || !place) return;
          const functionArguments = fittingArguments(input, place, data.functions);
          const stored = button && { id: button.id, revision: button.revision };
          if (!(await form.run(() => save(stored, { ...input, functionArguments, action, place }))))
            return;
          await unsaved.settle();
          back();
        }}
      >
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-xl font-semibold text-text">
            {t(button ? "customActions.buttons.editTitle" : "customActions.buttons.createTitle")}
          </h2>
          <span className="text-sm text-text-muted">{t("customActions.required")}</span>
        </div>
        {form.general ? (
          <p role="alert" className="text-sm text-danger">
            {form.general}
          </p>
        ) : null}
        <Labelled label={`${t("customActions.buttons.name")} *`} error={form.errorOf("name")}>
          <input
            className={controlClass}
            maxLength={MAX_BUTTON_NAME}
            value={input.name}
            onChange={(event) => change({ name: event.target.value })}
          />
        </Labelled>
        {withDescription ? (
          <Labelled label={t("customActions.description")} error={form.errorOf("description")}>
            <textarea
              className={controlClass}
              rows={2}
              maxLength={250}
              value={input.description}
              onChange={(event) => change({ description: event.target.value })}
            />
          </Labelled>
        ) : (
          <Button variant="ghost" size="sm" onPress={() => setWithDescription(true)}>
            {t("customActions.buttons.addDescription")}
          </Button>
        )}
        <RadioGroup
          label={`${t("customActions.buttons.defineAction")} *`}
          description={t("customActions.buttons.actionsNote")}
          value={action}
          onChange={(next) => {
            setAction(next as CustomButtonInput["action"]);
            if (start && !page) {
              setPage(pageOf(start));
              setPlace(start);
            }
            if (next === "component" && place === "mass") setPlace(null);
          }}
          options={ACTIONS.map((name) => ({
            value: name,
            label: t(`customActions.buttons.actions.${name}`),
            isDisabled:
              !WORKING.includes(name) ||
              // Only administrators connect functions.
              (name === "function" && !data.functions && button?.action !== "function"),
          }))}
        />
        {action ? (
          <RadioGroup
            label={`${t("customActions.buttons.page")} *`}
            description={t("customActions.buttons.wizardNote")}
            orientation="horizontal"
            value={page}
            onChange={(next) => {
              setPage(next as Page);
              setPlace(next === "related" ? "related" : null);
            }}
            options={PAGES.map((name) => ({
              value: name,
              label: t(`customActions.buttons.pages.${name}`),
              isDisabled: name === "wizard",
            }))}
          />
        ) : null}
        {page && PLACES[page] ? (
          <RadioGroup
            key={page}
            label={`${t("customActions.buttons.position")} *`}
            orientation="horizontal"
            value={place}
            onChange={(next) => setPlace(next as ButtonPlace)}
            options={PLACES[page].map((name) => ({
              value: name,
              label: t(`customActions.buttons.places.${name}`),
              // A component opens for one record.
              isDisabled: name === "mass" && action === "component",
            }))}
          />
        ) : null}
        {place ? (
          <>
            {action === "url" ? (
              <p className="text-sm text-text-muted">
                {t(`customActions.buttons.placeNotes.${place}`, { max: MAX_BUTTON_RECORDS })}
              </p>
            ) : null}
            {place === "related" ? (
              <Labelled
                label={`${t("customActions.buttons.relatedList")} *`}
                error={form.errorOf("relatedList")}
              >
                <select
                  className={controlClass}
                  value={input.relatedList ?? ""}
                  onChange={(event) => change({ relatedList: event.target.value || null })}
                >
                  <option value="">{t("customActions.chooseProfiles")}</option>
                  {relatedLists.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </Labelled>
            ) : null}
            {action === "function" ? (
              <ButtonFunction
                module={module}
                place={place}
                data={data}
                call={input}
                error={form.errorOf("functionId")}
                onChange={change}
              />
            ) : null}
            {action === "kiosk" ? (
              <Labelled
                label={`${t("customActions.buttons.kiosk")} *`}
                error={form.errorOf("kioskId")}
              >
                <select
                  className={controlClass}
                  value={kiosks.some(({ id }) => id === input.kioskId) ? (input.kioskId ?? "") : ""}
                  onChange={(event) => change({ kioskId: event.target.value || null })}
                >
                  <option value="">{t("customActions.chooseProfiles")}</option>
                  {kiosks.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
                <span className="text-sm text-text-muted">
                  {t(
                    data.kiosks.length
                      ? "customActions.buttons.kioskNote"
                      : "customActions.buttons.kioskNone",
                  )}
                </span>
              </Labelled>
            ) : null}
            {action === "webTab" ? (
              <Labelled
                label={`${t("customActions.buttons.webTab")} *`}
                error={form.errorOf("webTabId")}
              >
                <select
                  className={controlClass}
                  value={input.webTabId ?? ""}
                  onChange={(event) => change({ webTabId: event.target.value || null })}
                >
                  <option value="">{t("customActions.chooseProfiles")}</option>
                  {data.webTabs.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
                <span className="text-sm text-text-muted">
                  {t(
                    data.webTabs.length
                      ? "customActions.buttons.webTabNote"
                      : "customActions.buttons.webTabNone",
                  )}
                </span>
              </Labelled>
            ) : null}
            {action === "component" ? (
              <>
                <Labelled
                  label={`${t("customActions.buttons.component")} *`}
                  error={form.errorOf("componentId")}
                >
                  <select
                    className={controlClass}
                    value={input.componentId ?? ""}
                    onChange={(event) =>
                      change({ componentId: event.target.value || null, componentArguments: {} })
                    }
                  >
                    <option value="">{t("customActions.chooseProfiles")}</option>
                    {data.components.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <span className="text-sm text-text-muted">
                    {t(
                      data.components.length
                        ? "customActions.buttons.componentNote"
                        : "customActions.buttons.componentNone",
                    )}
                  </span>
                </Labelled>
                <ArgumentsEditor
                  variables={component?.variables ?? []}
                  fields={place === "list" ? [] : argumentFields}
                  value={input.componentArguments ?? {}}
                  error={form.errorOf("componentArguments")}
                  onChange={(componentArguments) => change({ componentArguments })}
                />
              </>
            ) : null}
            {action === "url" ? (
              <fieldset className="space-y-4">
                <legend className="mb-2 text-md font-semibold text-text">
                  {t("customActions.buttons.urlSection")}
                </legend>
                <AddressField
                  module={module}
                  fields={place === "list" ? undefined : data.fields}
                  value={input.url}
                  error={form.errorOf("url")}
                  onChange={(url) => change({ url })}
                />
                <EncodingChoice
                  label={t("customActions.encoding")}
                  value={input.encoding}
                  onChange={(encoding) => change({ encoding })}
                />
              </fieldset>
            ) : null}
            {onLayout ? (
              <MultiSelect
                showLabel
                label={`${t("customActions.buttons.layouts")} *`}
                placeholder={t("customActions.chooseProfiles")}
                options={data.layouts.map(({ id, label }) => ({ id, label: copy(label) }))}
                value={input.layoutIds}
                errorMessage={form.errorOf("layoutIds")}
                onChange={(layoutIds) => change({ layoutIds })}
              />
            ) : null}
          </>
        ) : null}
        <fieldset>
          <legend className="mb-2 text-md font-semibold text-text">
            {t("customActions.buttons.accessibility")}
          </legend>
          <ProfileChoice
            label={t("customActions.buttons.selectProfiles")}
            data={data}
            value={input.profileIds}
            error={form.errorOf("profileIds")}
            onChange={(profileIds) => change({ profileIds })}
          />
        </fieldset>
        <div className="flex gap-3">
          <Button type="submit" isDisabled={!complete || form.busy}>
            {t("common.actions.save")}
          </Button>
          <Button variant="secondary" isDisabled={form.busy} onPress={() => leaveOpenForms(back)}>
            {t("common.actions.cancel")}
          </Button>
        </div>
      </form>
      {unsaved.dialog}
    </ModuleFrame>
  );
}
