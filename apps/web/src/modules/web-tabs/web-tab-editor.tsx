"use client";

import type { ComponentVariable } from "@crm/core/ui-components/model";
import {
  filledAddress,
  fixedComponentArguments,
  WEB_TAB_FOLDERS,
  WEB_TAB_LIMITS,
  WEB_TAB_VALUES,
  type WebTab,
  type WebTabInput,
  type WebTabParameter,
  type WebTabValue,
  type WebTabValues,
  webAddress,
  webTabParameterSchema,
} from "@crm/core/web-tabs/model";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { newKey } from "@/modules/automation-rules/draft";
import { ArgumentsEditor } from "@/modules/ui-builder/arguments-editor";
import { saveWebTab } from "./actions";
import { folderKey, type Named } from "./web-tab-list";

interface ParameterRow {
  key: string;
  name: string;
  /** Empty until something is chosen. */
  choice: WebTabValue | "text" | "";
  text: string;
}
const emptyRow = (): ParameterRow => ({ key: newKey(), name: "", choice: "", text: "" });
const rowOf = ({ name, value }: WebTabParameter): ParameterRow => ({
  key: newKey(),
  name,
  choice: value.kind === "text" ? "text" : value.value,
  text: value.kind === "text" ? value.text : "",
});
const parameterOf = ({ name, choice, text }: ParameterRow): WebTabParameter | null =>
  choice
    ? {
        name: name.trim(),
        value: choice === "text" ? { kind: "text", text } : { kind: "merge", value: choice },
      }
    : null;

/** Creates a web tab, or changes `tab`. */
const ADDRESS_START = "https://";

export function WebTabEditor({
  orgSlug,
  tab,
  profiles,
  values,
  widgets,
  components = [],
}: {
  orgSlug: string;
  tab?: WebTab;
  /** Without the administrators, who open every tab. */
  profiles: readonly Named[];
  /** The editor's own details, for the preview. */
  values: WebTabValues;
  /** Widgets made for a web tab. */
  widgets: readonly Named[];
  components?: readonly (Named & { variables: readonly ComponentVariable[] })[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [name, setName] = useState(tab?.name ?? "");
  const [url, setUrl] = useState(tab?.url ?? "");
  const [source, setSource] = useState<"link" | "widget" | "component">(
    tab?.componentId ? "component" : tab?.widgetId ? "widget" : "link",
  );
  const [componentId, setComponentId] = useState(tab?.componentId ?? "");
  const [componentArguments, setComponentArguments] = useState(tab?.componentArguments ?? {});
  const component = components.find(({ id }) => id === componentId);
  const [widgetId, setWidgetId] = useState(tab?.widgetId ?? "");
  const [adding, setAdding] = useState(Boolean(tab?.parameters.length));
  const [rows, setRows] = useState<readonly ParameterRow[]>(() =>
    tab?.parameters.length ? tab.parameters.map(rowOf) : [emptyRow()],
  );
  const [profileIds, setProfileIds] = useState<readonly string[]>(tab?.profileIds ?? []);
  const [folder, setFolder] = useState(tab?.folder ?? "root");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [changed] = useChanged([
    name,
    source,
    widgetId,
    componentId,
    componentArguments,
    url,
    adding,
    rows,
    profileIds,
    folder,
  ]);
  const unsaved = useUnsavedChanges(changed);
  const list = `/crm/${orgSlug}/settings/web-tabs`;

  const parameters = adding ? rows.flatMap((row) => parameterOf(row) ?? []) : [];
  const setRow = (key: string, patch: Partial<ParameterRow>) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  function check(): string[] {
    const found: string[] = [];
    if (!name.trim() || name.trim().length > WEB_TAB_LIMITS.name)
      found.push(t("webTabs.problem.name", { max: WEB_TAB_LIMITS.name }));
    if (source === "component") {
      if (!component) found.push(t("webTabs.componentUnavailable"));
      return found;
    }
    if (source === "widget") return found;
    if (!webAddress(url.trim())) found.push(t("webTabs.problem.url"));
    if (!adding) return found;
    if (rows.some(({ choice }) => !choice)) found.push(t("webTabs.problem.parameterValue"));
    if (rows.some((row) => !webTabParameterSchema.shape.name.safeParse(row.name).success))
      found.push(t("webTabs.problem.parameterName"));
    else if (new Set(rows.map((row) => row.name.trim())).size !== rows.length)
      found.push(t("webTabs.problem.parameterRepeated"));
    return found;
  }

  async function save() {
    const found = check();
    setProblems(found);
    if (found.length) return;
    setBusy(true);
    const input: WebTabInput = {
      name: name.trim(),
      url: source === "link" ? url.trim() : "",
      widgetId: source === "widget" ? widgetId : null,
      ...(source === "component" && {
        componentId,
        componentArguments: Object.fromEntries(
          Object.entries(componentArguments).filter(([key]) =>
            component?.variables.some(({ name }) => name === key),
          ),
        ),
      }),
      parameters: source === "link" ? parameters : [],
      profileIds: [...profileIds],
      folder,
    };
    const result = await saveWebTab(
      orgSlug,
      input,
      tab && { id: tab.id, revision: tab.revision },
    ).catch((): ActionState => ({ status: "error", message: t("common.error") }));
    if (result.status === "error") {
      setBusy(false);
      const sentences = Object.values(result.fieldErrors ?? {}).flat();
      return setProblems(sentences.length ? [...new Set(sentences)] : [result.message]);
    }
    await unsaved.settle();
    router.push(list);
    router.refresh();
  }

  return (
    <section
      aria-label={t(tab ? "webTabs.edit" : "webTabs.create")}
      className="max-w-4xl space-y-6 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <h2 className="text-xl font-semibold text-text">
        {t(tab ? "webTabs.edit" : "webTabs.create")}
      </h2>
      {problems.length > 0 && (
        <ul role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <Labeled label={`${t("webTabs.name")} *`}>
        <input
          className={controlClass}
          value={name}
          maxLength={WEB_TAB_LIMITS.name}
          onChange={(event) => setName(event.target.value)}
        />
      </Labeled>
      <div className="space-y-1">
        <Labeled label={t("webTabs.source")}>
          <select
            className={controlClass}
            value={source}
            onChange={(event) => setSource(event.target.value as typeof source)}
          >
            <option value="link">{t("webTabs.sources.link")}</option>
            <option value="widget">{t("webTabs.sources.widget")}</option>
            <option value="component">{t("webTabs.sources.component")}</option>
          </select>
        </Labeled>
      </div>
      {source === "component" ? (
        <div className="space-y-3">
          <Choice
            label={`${t("webTabs.sources.component")} *`}
            value={component?.id ?? ""}
            options={[
              { id: "", label: t("webTabs.choose") },
              ...components.map(({ id, name }) => ({ id, label: name })),
            ]}
            onChange={(id) => {
              setComponentId(id);
              setComponentArguments({});
            }}
          />
          {componentId && !component && <p role="status">{t("webTabs.componentUnavailable")}</p>}
          <ArgumentsEditor
            variables={component?.variables ?? []}
            fields={[]}
            value={componentArguments}
            onChange={(next) => setComponentArguments(fixedComponentArguments.parse(next))}
          />
        </div>
      ) : source === "widget" ? (
        <div className="space-y-1">
          <Choice
            label={`${t("webTabs.sources.widget")} *`}
            value={widgetId}
            options={[
              { id: "", label: t("webTabs.choose") },
              ...widgets.map(({ id, name: widget }) => ({ id, label: widget })),
            ]}
            onChange={setWidgetId}
          />
          <p className="text-sm text-text-muted">
            {t("webTabs.widgetHint")}{" "}
            <Link href={`/crm/${orgSlug}/settings/widgets`}>{t("webTabs.widgetPage")}</Link>
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-1">
            <Labeled label={`${t("webTabs.link")} *`}>
              <input
                className={controlClass}
                type="url"
                placeholder={ADDRESS_START}
                value={url}
                maxLength={WEB_TAB_LIMITS.url}
                onChange={(event) => setUrl(event.target.value)}
              />
            </Labeled>
            <p className="text-sm text-text-muted">{t("webTabs.linkHint")}</p>
          </div>
          <div className="space-y-3">
            <Switch label={t("webTabs.parameters")} isSelected={adding} onChange={setAdding} />
            {adding && (
              <>
                <p className="text-sm text-text-muted">{t("webTabs.parametersHint")}</p>
                {rows.map((row, index) => {
                  const number = index + 1;
                  return (
                    <div key={row.key} className="flex flex-wrap items-center gap-2">
                      <input
                        className={`${controlClass} w-48`}
                        aria-label={t("webTabs.parameterName", { number })}
                        value={row.name}
                        maxLength={100}
                        onChange={(event) => setRow(row.key, { name: event.target.value })}
                      />
                      <span aria-hidden="true">=</span>
                      <Choice
                        hideLabel
                        label={t("webTabs.parameterValue", { number })}
                        value={row.choice}
                        options={[
                          { id: "", label: t("webTabs.choose") },
                          ...WEB_TAB_VALUES.map((id) => ({
                            id: id as ParameterRow["choice"],
                            label: t(`webTabs.values.${id}`),
                          })),
                          { id: "text", label: t("webTabs.custom") },
                        ]}
                        onChange={(choice) => setRow(row.key, { choice })}
                      />
                      {row.choice === "text" && (
                        <input
                          className={`${controlClass} w-56`}
                          aria-label={t("webTabs.customValue", { number })}
                          value={row.text}
                          maxLength={500}
                          onChange={(event) => setRow(row.key, { text: event.target.value })}
                        />
                      )}
                      {rows.length > 1 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("webTabs.removeParameter", { number })}
                          onPress={() => setRows(rows.filter(({ key }) => key !== row.key))}
                        >
                          <X className="size-3" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  );
                })}
                {rows.some(({ choice }) => choice === "text") && (
                  <p className="text-sm text-text-muted">{t("webTabs.customHint")}</p>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  isDisabled={rows.length >= WEB_TAB_LIMITS.parameters}
                  onPress={() => setRows([...rows, emptyRow()])}
                >
                  {t("webTabs.addParameter")}
                </Button>
              </>
            )}
            <div className="rounded-md bg-surface-muted p-3 text-sm">
              <p className="font-semibold text-text">{t("webTabs.preview")}</p>
              <output className="block break-all text-text">
                {webAddress(url.trim())
                  ? filledAddress({ url: url.trim(), parameters }, values)
                  : "—"}
              </output>
              <p className="text-text-muted">{t("webTabs.previewHint")}</p>
            </div>
          </div>
        </>
      )}
      <fieldset className="space-y-2">
        <legend className="text-sm text-text-muted">{t("webTabs.access")}</legend>
        <p className="text-sm text-text-muted">{t("webTabs.accessHint")}</p>
        {profiles.map(({ id, name: profile }) => (
          <label key={id} className="flex items-center gap-2 text-sm text-text">
            <input
              type="checkbox"
              checked={profileIds.includes(id)}
              onChange={(event) =>
                setProfileIds(
                  event.target.checked
                    ? [...profileIds, id]
                    : profileIds.filter((chosen) => chosen !== id),
                )
              }
            />
            {accessName(profile, t)}
          </label>
        ))}
      </fieldset>
      <Choice
        label={t("webTabs.folder")}
        value={folder}
        options={WEB_TAB_FOLDERS.map((id) => ({ id, label: t(folderKey(id)) }))}
        onChange={setFolder}
      />
      <div className="flex gap-2">
        <Button
          isDisabled={
            busy ||
            !name.trim() ||
            !(source === "component" ? component : source === "widget" ? widgetId : url.trim())
          }
          onPress={() => void save()}
        >
          {t("common.actions.save")}
        </Button>
        <Button variant="secondary" isDisabled={busy} onPress={() => router.push(list)}>
          {t("common.actions.cancel")}
        </Button>
      </div>
      {unsaved.dialog}
    </section>
  );
}
