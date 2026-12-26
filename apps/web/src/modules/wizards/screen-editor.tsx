"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  newButton,
  newId,
  newSection,
  screenFields,
  screenItems,
  WIZARD_LIMITS,
  type WizardDefinition,
  type WizardItem,
  type WizardScreen,
} from "@crm/core/wizards/model";
import { type DragEvent, type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { ButtonPanel } from "./button-panel";
import { type FieldLabel, NotYet } from "./controls";
import {
  buttonStyle,
  canAddText,
  fieldItem,
  insertItem,
  knownFields,
  moveItem,
  pruned,
  removeItem,
  stepOf,
  textItem,
  withButton,
} from "./draft";
import { WizardElementEditor } from "./element-editor";
import { RulesEditor } from "./rules-editor";
import type { WizardChoices } from "./types";

const FIELD_MIME = "application/x-wizard-field";
const ITEM_MIME = "application/x-wizard-item";

/** Sections, fields, texts and buttons of one screen, with the palette they come from. */
export function ScreenEditor({
  definition,
  screen,
  choices,
  fieldLabel,
  onChange,
  onDiscard,
  onDone,
}: {
  definition: WizardDefinition;
  screen: WizardScreen;
  choices: WizardChoices;
  fieldLabel: FieldLabel;
  onChange: (screen: WizardScreen) => void;
  onDiscard: () => void;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const root = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState(screen.sections[0]?.id ?? "");
  const [buttonId, setButtonId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const { sections, buttons } = screen;
  const byName = new Map(choices.fields.map((field) => [field.apiName, field]));
  const known = knownFields(definition, screen, choices.form.companions);
  const placed = new Set(definition.screens.flatMap(screenFields));
  const button = buttons.find(({ id }) => id === buttonId);
  const section = Math.max(
    0,
    sections.findIndex(({ id }) => id === target),
  );
  const sectionName = (index: number) =>
    sections[index]?.title || t("wizards.sectionNumber", { number: index + 1 });
  const nameOf = (name: string) => {
    const field = byName.get(name);
    return field ? fieldLabel(field) : name;
  };
  const itemName = (item: WizardItem) =>
    item.kind === "field"
      ? nameOf(item.field)
      : item.kind === "text"
        ? item.text.slice(0, 40)
        : t(`wizards.${item.kind}`);
  const items = screenItems(screen);
  const queryCount = definition.screens
    .flatMap((other) => screenItems(other.id === screen.id ? screen : other))
    .filter(({ kind }) => kind === "query").length;
  const bindingFields = choices.fields.filter(
    ({ apiName, masked }) => !masked && known.has(apiName),
  );
  const replaceElement = (next: WizardItem) =>
    onChange({
      ...screen,
      sections: sections.map((one) => ({
        ...one,
        items: one.items.map((item) => (item.id === next.id ? next : item)),
      })),
    });

  const wanted = search.trim().toLocaleLowerCase("tr");
  const free = choices.form.sections
    .flatMap(({ fields }) => fields)
    .flatMap((name) => byName.get(name) ?? [])
    .filter(
      (field) =>
        !placed.has(field.apiName) &&
        (!wanted || fieldLabel(field).toLocaleLowerCase("tr").includes(wanted)),
    );
  const mandatory = new Set(choices.form.mandatory);

  const add = (item: WizardItem, to?: { section: number; index: number }) => {
    // A screen without a section gets one with its first field.
    if (!sections.length) {
      const first = {
        ...newSection(t("wizards.sectionNumber", { number: 1 })),
        items: [item],
      };
      setTarget(first.id);
      return onChange({ ...screen, sections: [first] });
    }
    const last = sections[section]?.items.length ?? 0;
    if ((sections[to?.section ?? section]?.items.length ?? 0) >= WIZARD_LIMITS.sectionItems) return;
    onChange(insertItem(screen, item, to ?? { section, index: last }));
  };
  const move = (id: string, step: -1 | 1) => {
    const to = stepOf(screen, id, step);
    if (!to) return;
    onChange(moveItem(screen, id, to));
    // The row may have been drawn anew in the next section.
    requestAnimationFrame(() =>
      root.current
        ?.querySelector<HTMLElement>(`[data-item="${id}"] [data-step="${step}"]`)
        ?.focus(),
    );
  };
  const drop = (event: DragEvent, to: { section: number; index: number }) => {
    const field = event.dataTransfer.getData(FIELD_MIME);
    const item = event.dataTransfer.getData(ITEM_MIME);
    if (!field && !item) return;
    event.preventDefault();
    event.stopPropagation();
    setOver(null);
    if (item) onChange(moveItem(screen, item, to));
    else if (byName.has(field) && !placed.has(field)) add(fieldItem(field), to);
  };
  const droppable = (key: string, to: { section: number; index: number }) => ({
    onDragOver: (event: DragEvent) => {
      if (![FIELD_MIME, ITEM_MIME].some((type) => event.dataTransfer.types.includes(type))) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(key);
    },
    onDragLeave: () => setOver(null),
    onDrop: (event: DragEvent) => drop(event, to),
  });

  const palette = (label: string, fields: readonly FieldDefinition[]): ReactNode =>
    fields.length > 0 && (
      <section aria-label={label} className="space-y-2">
        <h4 className="font-semibold text-sm text-text">{label}</h4>
        <ul className="space-y-1">
          {fields.map((field) => (
            <li key={field.apiName}>
              <button
                type="button"
                draggable
                aria-label={t("wizards.addField", { name: fieldLabel(field) })}
                className="w-full cursor-grab truncate rounded-md border border-border bg-surface px-3 py-1.5 text-left text-md text-text outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-focus-ring"
                onDragStart={(event) => event.dataTransfer.setData(FIELD_MIME, field.apiName)}
                onClick={() => add(fieldItem(field.apiName))}
              >
                {fieldLabel(field)}
                {mandatory.has(field.apiName) && <span className="text-danger"> *</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <div ref={root} className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Labeled label={t("wizards.screenName")}>
          <input
            className={`${controlClass} w-72`}
            maxLength={100}
            value={screen.name}
            onChange={(event) => {
              const name = event.target.value;
              // The heading follows the name until somebody gives it one of its own.
              onChange({
                ...screen,
                name,
                segment: screen.segment === screen.name ? name : screen.segment,
              });
            }}
          />
        </Labeled>
        <Button variant="secondary" aria-pressed={!button} onPress={() => setButtonId(null)}>
          {t("wizards.settings")}
        </Button>
        <div className="grow" />
        <Button variant="secondary" onPress={onDiscard}>
          {t("wizards.discard")}
        </Button>
        <Button onPress={onDone}>{t("wizards.done")}</Button>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[200px_minmax(0,1fr)_300px] 2xl:grid-cols-[240px_minmax(0,1fr)_380px]">
        <aside
          aria-label={t("wizards.components")}
          className="rounded-md border border-border p-3 lg:max-h-[calc(100vh-160px)] lg:overflow-auto"
        >
          <Tabs>
            <TabList aria-label={t("wizards.components")}>
              <Tab id="fields">{t("wizards.fields")}</Tab>
              <Tab id="components">{t("wizards.components")}</Tab>
            </TabList>
            <TabPanel id="fields" className="space-y-4">
              <input
                type="search"
                aria-label={t("wizards.searchFields")}
                placeholder={t("wizards.searchFields")}
                className={`${controlClass} w-full`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <p className="text-sm text-text-muted">{t("wizards.paletteHint")}</p>
              {palette(
                t("wizards.mandatoryFields"),
                free.filter(({ apiName }) => mandatory.has(apiName)),
              )}
              {palette(
                t("wizards.otherFields"),
                free.filter(({ apiName }) => !mandatory.has(apiName)),
              )}
              {!free.length && !wanted && (
                <p className="text-sm text-text-muted">{t("wizards.allPlaced")}</p>
              )}
              <NotYet label={t("wizards.recordImage")} note={t("wizards.recordImageNote")} />
            </TabPanel>
            <TabPanel id="components" className="space-y-3">
              <Button
                variant="secondary"
                className="w-full"
                isDisabled={!canAddText(screen)}
                onPress={() => add(textItem(t("wizards.text")))}
              >
                {t("wizards.addText")}
              </Button>
              <Button
                variant="secondary"
                className="w-full"
                isDisabled={!choices.widgets?.length || items.some(({ kind }) => kind === "widget")}
                onPress={() => add({ kind: "widget", id: newId(), widgetId: "" })}
              >
                {t("wizards.widget")}
              </Button>
              <Button
                variant="secondary"
                className="w-full"
                isDisabled={
                  !choices.queries?.length ||
                  queryCount >= WIZARD_LIMITS.queries ||
                  items.some(({ kind }) => kind === "query")
                }
                onPress={() => add({ kind: "query", id: newId(), queryId: "", parameters: {} })}
              >
                {t("wizards.query")}
              </Button>
              <Button
                variant="secondary"
                className="w-full"
                isDisabled={sections.length >= WIZARD_LIMITS.sections}
                onPress={() => {
                  const next = newSection(
                    t("wizards.sectionNumber", { number: sections.length + 1 }),
                  );
                  setTarget(next.id);
                  onChange({ ...screen, sections: [...sections, next] });
                }}
              >
                {t("wizards.addSection")}
              </Button>
            </TabPanel>
          </Tabs>
        </aside>
        <div className="space-y-4">
          {sections.map((one, index) => (
            <div
              key={one.id}
              data-section={one.id}
              className={`space-y-3 rounded-md border p-4 ${
                index === section ? "border-primary" : "border-border"
              }`}
              {...droppable(one.id, { section: index, index: one.items.length })}
            >
              <div className="flex flex-wrap items-end gap-3">
                <Labeled label={t("wizards.sectionTitle")}>
                  <input
                    className={controlClass}
                    maxLength={100}
                    value={one.title}
                    onChange={(event) =>
                      onChange({
                        ...screen,
                        sections: sections.map((other) =>
                          other.id === one.id ? { ...other, title: event.target.value } : other,
                        ),
                      })
                    }
                  />
                </Labeled>
                <Choice
                  label={t("wizards.columns")}
                  value={String(one.columns) as "1" | "2"}
                  options={[
                    { id: "1", label: t("wizards.oneColumn") },
                    { id: "2", label: t("wizards.twoColumns") },
                  ]}
                  onChange={(columns) =>
                    onChange({
                      ...screen,
                      sections: sections.map((other) =>
                        other.id === one.id
                          ? { ...other, columns: columns === "1" ? 1 : 2 }
                          : other,
                      ),
                    })
                  }
                />
                <div className="grow" />
                {sections.length > 1 && index !== section && (
                  <Button variant="ghost" size="sm" onPress={() => setTarget(one.id)}>
                    {t("wizards.addHere")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("wizards.removeSection", { name: sectionName(index) })}
                  onPress={() =>
                    onChange(
                      pruned({ ...screen, sections: sections.filter(({ id }) => id !== one.id) }),
                    )
                  }
                >
                  {t("wizards.delete")}
                </Button>
              </div>
              <ul className={`grid gap-2 ${one.columns === 2 ? "sm:grid-cols-2" : ""}`}>
                {one.items.map((item, position) => {
                  const name = itemName(item);
                  const gone = item.kind === "field" && !byName.has(item.field);
                  return (
                    <li
                      key={item.id}
                      data-item={item.id}
                      draggable={item.kind === "field"}
                      className={`flex items-center rounded-md border bg-surface py-1.5 pr-1 pl-3 ${
                        item.kind !== "field" ? "sm:col-span-full" : "cursor-grab"
                      } ${gone ? "border-danger" : over === item.id ? "border-primary" : "border-border"}`}
                      onDragStart={(event) => event.dataTransfer.setData(ITEM_MIME, item.id)}
                      {...droppable(item.id, { section: index, index: position })}
                    >
                      <div className="min-w-0 grow">
                        {item.kind === "text" ? (
                          <textarea
                            aria-label={t("wizards.textContent")}
                            className={`${controlClass} w-full`}
                            rows={2}
                            maxLength={2000}
                            value={item.text}
                            onChange={(event) =>
                              onChange({
                                ...screen,
                                sections: sections.map((other) => ({
                                  ...other,
                                  items: other.items.map((entry) =>
                                    entry.id === item.id
                                      ? { ...item, text: event.target.value }
                                      : entry,
                                  ),
                                })),
                              })
                            }
                          />
                        ) : item.kind === "field" ? (
                          <span className="block truncate text-md text-text" title={name}>
                            {name}
                            {mandatory.has(item.field) && <span className="text-danger"> *</span>}
                            {gone && (
                              <span className="block text-danger text-sm">
                                {t("wizards.problem.field_gone")}
                              </span>
                            )}
                          </span>
                        ) : (
                          <WizardElementEditor
                            item={item}
                            choices={choices}
                            fields={bindingFields.map((field) => ({
                              id: field.apiName,
                              label: fieldLabel(field),
                            }))}
                            onChange={replaceElement}
                          />
                        )}
                      </div>
                      {([-1, 1] as const).map((step) => (
                        <Button
                          key={step}
                          data-step={step}
                          variant="ghost"
                          size="sm"
                          className="min-w-0 px-1.5"
                          isDisabled={!stepOf(screen, item.id, step)}
                          aria-label={t(step < 0 ? "wizards.moveUp" : "wizards.moveDown", { name })}
                          onPress={() => move(item.id, step)}
                        >
                          {step < 0 ? "↑" : "↓"}
                        </Button>
                      ))}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-w-0 px-1.5"
                        aria-label={t("wizards.remove", { name })}
                        onPress={() => onChange(removeItem(screen, item.id))}
                      >
                        <Icons.close className="size-4" aria-hidden />
                      </Button>
                    </li>
                  );
                })}
              </ul>
              {!one.items.length && (
                <p className="rounded-md border border-border border-dashed p-4 text-center text-sm text-text-muted">
                  {t("wizards.dropHere")}
                </p>
              )}
            </div>
          ))}
          <fieldset
            aria-label={t("wizards.button")}
            className="flex flex-wrap items-center gap-3 rounded-md border border-border p-4"
          >
            {buttons.map((one) => (
              <button
                key={one.id}
                type="button"
                aria-pressed={one.id === buttonId}
                className={`px-4 py-1.5 font-semibold text-md outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  one.id === buttonId ? "ring-2 ring-primary ring-offset-2" : ""
                }`}
                style={buttonStyle(one)}
                onClick={() => setButtonId(one.id)}
              >
                {one.name || "—"}
              </button>
            ))}
            <Button
              variant="secondary"
              size="sm"
              isDisabled={buttons.length >= WIZARD_LIMITS.buttons}
              onPress={() => {
                const next = newButton(t("wizards.buttonNumber", { number: buttons.length + 1 }));
                onChange({ ...screen, buttons: [...buttons, next] });
                setButtonId(next.id);
              }}
            >
              + {t("wizards.addButton")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              isDisabled={!choices.functions?.length || buttons.length >= WIZARD_LIMITS.buttons}
              onPress={() => {
                const next = newButton(t("wizards.customButton"), {
                  functionCall: { functionId: null, functionArguments: [] },
                });
                onChange({ ...screen, buttons: [...buttons, next] });
                setButtonId(next.id);
              }}
            >
              + {t("wizards.customButton")}
            </Button>
          </fieldset>
        </div>
        <aside
          aria-label={button ? t("wizards.button") : t("wizards.settings")}
          className="space-y-5 rounded-md border border-border p-4 lg:max-h-[calc(100vh-160px)] lg:overflow-auto"
        >
          {button ? (
            <ButtonPanel
              key={button.id}
              button={button}
              screen={screen}
              screens={definition.screens}
              known={known}
              choices={choices}
              onChange={(next) => onChange(withButton(screen, next))}
              onRemove={() => {
                setButtonId(null);
                onChange({ ...screen, buttons: buttons.filter(({ id }) => id !== button.id) });
              }}
            />
          ) : (
            <>
              <h3 className="font-semibold text-lg text-text">{t("wizards.settings")}</h3>
              <SegmentInput screen={screen} onChange={onChange} />
              <Choice
                label={t("wizards.tabOrder")}
                value={screen.tabOrder}
                options={(["across", "down"] as const).map((id) => ({
                  id,
                  label: t(`wizards.tabOrders.${id}`),
                }))}
                onChange={(tabOrder) => onChange({ ...screen, tabOrder })}
              />
              <section aria-label={t("wizards.rules")} className="space-y-3">
                <h4 className="font-semibold text-md text-text">{t("wizards.rules")}</h4>
                <RulesEditor
                  screen={screen}
                  known={known}
                  choices={choices}
                  fieldLabel={fieldLabel}
                  onChange={(rules) => onChange({ ...screen, rules })}
                />
              </section>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

export function SegmentInput({
  screen,
  onChange,
}: {
  screen: WizardScreen;
  onChange: (screen: WizardScreen) => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="space-y-1">
      <Labeled label={t("wizards.segment")}>
        <input
          className={controlClass}
          maxLength={100}
          value={screen.segment}
          onChange={(event) => onChange({ ...screen, segment: event.target.value })}
        />
      </Labeled>
      <p className="text-sm text-text-muted">{t("wizards.segmentHint")}</p>
    </div>
  );
}
