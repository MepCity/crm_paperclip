"use client";

import type { CustomizationField, LayoutDefinition } from "@crm/core/customization";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Dialog, Modal } from "react-aria-components";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { DialogOverlay } from "@/components/ui/dialog-overlay";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { useFormat } from "@/lib/format-context";
import {
  changesOf,
  draftOf,
  type FieldDraft,
  type FieldKind,
  newDraft,
  relatedSubforms,
  withKind,
} from "./field-draft";
import { fieldSections, sectionOf, withFieldPlaced, withFieldRemoved } from "./fields-api";
import type { FieldEditorData } from "./fields-editor";
import { LayoutActions, LayoutCanvas, sectionClosed } from "./layout-canvas";
import { LayoutProperties, LayoutRemoval, useLayoutRemoval } from "./layout-dialogs";
import {
  CONFIGURED_KINDS,
  draftCommand,
  draftIssues,
  type FieldEdit,
  fieldPreviews,
  isCustomField,
  kindDisabled,
  type LayoutText,
  startDraft,
} from "./layout-draft";
import { useLayoutDrag } from "./layout-drag";
import { LayoutPalette } from "./layout-palette";
import {
  addSection,
  type FieldPosition,
  placeField,
  reorderSection,
  saveLayoutDraft,
} from "./layouts-api";

type EditorProps = Omit<FieldEditorData, "revision" | "layout" | "retired"> & {
  orgSlug: string;
  module: string;
  initialLayout: LayoutDefinition;
  layouts?: readonly LayoutDefinition[];
  retired?: CustomizationField[];
  initialRevision: string;
  onCancel: () => void;
  onSaved?: (
    layout: LayoutDefinition,
    nextRevision: string,
    fields: CustomizationField[],
    retired: CustomizationField[],
  ) => void;
};

type Properties = {
  historyOnly?: boolean;
  id: string;
  initial: FieldDraft;
  cancelCreation?: boolean;
};
const EMPTY_FIELDS: CustomizationField[] = [];
const EMPTY_RELATED: NonNullable<FieldEditorData["related"]> = [];
const EMPTY_IDS: readonly string[] = [];

export function LayoutEditor({
  orgSlug,
  module,
  initialLayout,
  layouts,
  fields,
  closed = EMPTY_IDS,
  retired = EMPTY_FIELDS,
  related: loadedRelated = EMPTY_RELATED,
  users,
  sets,
  health,
  initialRevision,
  onCancel,
  onSaved,
}: EditorProps) {
  const t = useUiTranslations();
  const text: LayoutText = (key, values) => t(`settings.layoutEditor.${key}` as MessageKey, values);
  const copy = useSettingsLabel();
  const display = useMetadataDisplayAdapter();
  const { timeZone } = useFormat();
  const router = useRouter();
  const [draft, setDraft] = useState(() => startDraft(initialLayout));
  const [stored, setStored] = useState({ revision: initialRevision, fields, retired });
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const previousRevision = useRef(initialRevision);
  const lastPosition = useRef<FieldPosition | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<{ id: string; select: boolean; control?: string }>();
  const [properties, setProperties] = useState<Properties>();
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const [refreshing, startRefresh] = useTransition();
  const saving = sending || refreshing;
  const [failure, setFailure] = useState<{ message: string; stale: boolean } | null>(null);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [saved, setSaved] = useState(false);
  const removal = useLayoutRemoval(orgSlug, module);
  const { layout } = draft;

  useEffect(() => {
    setStored({ revision: initialRevision, fields, retired });
  }, [initialRevision, fields, retired]);

  useEffect(() => {
    if (previousRevision.current === initialRevision) return;
    previousRevision.current = initialRevision;
    if (changed) return;
    const latest =
      initialLayout.id === layout.id ? initialLayout : layouts?.find(({ id }) => id === layout.id);
    if (!latest) return;
    const next = startDraft(latest);
    setDraft(next);
    keep(next);
  }, [changed, initialLayout, initialRevision, keep, layout.id, layouts]);

  useEffect(() => {
    if (!focus) return;
    const item = [
      ...(root.current?.querySelectorAll<HTMLElement>("[data-layout-item]") ?? []),
    ].find((node) => node.dataset.layoutItem === focus.id);
    const frame = requestAnimationFrame(() => {
      const control =
        item?.querySelector<HTMLElement>(focus.control ?? "[data-layout-focus]") ??
        item?.querySelector<HTMLElement>("button");
      control?.focus();
      if (focus.select && control instanceof HTMLInputElement) control.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [focus]);

  const active = useMemo(
    () => fieldPreviews(draft, stored.fields, stored.retired),
    [draft, stored.fields, stored.retired],
  );
  const related = useMemo(
    () => [
      ...relatedSubforms(
        module,
        active.filter((field) => !closed.includes(field.id)),
      ),
      ...loadedRelated.filter(({ subform }) => subform === undefined),
    ],
    [module, active, closed, loadedRelated],
  );
  const byId = useMemo(
    () => new Map(active.filter((field) => !field.addressPart).map((field) => [field.id, field])),
    [active],
  );
  const writableAddresses = new Set(
    active.flatMap((field) =>
      field.addressPart && !field.readOnly ? [field.addressPart.parent] : [],
    ),
  );
  const base = useMemo(
    () => new Map([...stored.fields, ...stored.retired].map((field) => [field.id, field])),
    [stored.fields, stored.retired],
  );
  const labelOf = (field: CustomizationField) =>
    isCustomField(field.id) ? field.label : copy(display.getFieldLabel(module, field));
  const shown = (item: LayoutDefinition) =>
    item.isDefault && ["Default", "", "Standard"].includes(item.label)
      ? copy("Standard")
      : item.label;
  const visibleSections = fieldSections(layout).filter(
    (section) => !sectionClosed(section, closed),
  );
  const placed = new Set(layout.sections.flatMap((section) => section.columns.flat()));
  const unused = [...byId.values()].filter(
    (field) => !placed.has(field.id) && !closed.includes(field.id),
  );
  const removed = stored.retired.filter(
    (field) => !field.addressPart && !draft.restore.includes(field.id),
  );
  for (const field of stored.fields)
    if (!field.addressPart && draft.retire.includes(field.id) && !closed.includes(field.id))
      removed.push({ ...field, lifecycle: "retired" });

  function focusItem(id: string, select = false, control?: string) {
    setFocus({ id, select, control });
  }

  function update(transform: (current: typeof draft) => typeof draft, id?: string) {
    setSaved(false);
    setDraft(transform);
    if (id && errors[id]) setErrors(({ [id]: _, ...rest }) => rest);
  }
  function changeLayout(transform: (current: LayoutDefinition) => LayoutDefinition) {
    update((current) => ({ ...current, layout: transform(current.layout) }));
  }

  function insertSection(index = layout.sections.length) {
    const appended = addSection(layout, text("newSection"));
    const id = appended.sections.at(-1)?.id;
    lastPosition.current = id ? { section: id, column: 0 } : null;
    changeLayout(() => reorderSection(appended, appended.sections.length - 1, index));
    if (id) focusItem(id, true, "[data-layout-focus]");
  }

  function addField(kind: FieldKind, target?: FieldPosition) {
    if (saving || kindDisabled(kind, module, active, related)) return;
    const remembered = lastPosition.current;
    const last =
      visibleSections.find(({ id }) => id === remembered?.section) ?? visibleSections.at(-1);
    let next = layout;
    if (!target) {
      // An image-only or legacy empty layout still needs somewhere to put the first field.
      if (!last) next = addSection(layout, text("newSection"));
      const section = last ?? next.sections.at(-1);
      if (!section) return;
      const column =
        section.id === remembered?.section && section.columns[remembered.column]
          ? remembered.column
          : 0;
      target = { section: section.id, column };
    }
    const id = `draft:${crypto.randomUUID()}`;
    const field = withKind(newDraft(target.section, "Accounts"), kind);
    lastPosition.current = { section: target.section, column: target.column };
    const placedLayout = placeField(next, id, target);
    update((current) => ({
      ...current,
      layout: placedLayout,
      create: { ...current.create, [id]: field },
    }));
    if (CONFIGURED_KINDS.has(kind)) setProperties({ id, initial: field, cancelCreation: true });
    else focusItem(id, true, "[data-layout-focus]");
  }

  function placeExisting(id: string, target?: FieldPosition) {
    if (closed.includes(id) || base.get(id)?.addressPart) return;
    update((current) => {
      const section = visibleSections[0];
      const placement =
        target || section ? current.layout : addSection(current.layout, text("newSection"));
      const next = target
        ? placeField(placement, id, target)
        : withFieldPlaced(placement, id, section?.id ?? placement.sections.at(-1)?.id);
      if (!sectionOf(next, id)) return current;
      return {
        ...current,
        layout: next,
        retire: current.retire.filter((candidate) => candidate !== id),
        restore:
          stored.retired.some((field) => field.id === id) && !current.restore.includes(id)
            ? [...current.restore, id]
            : current.restore,
      };
    }, id);
    if (target) lastPosition.current = { section: target.section, column: target.column };
  }

  const drag = useLayoutDrag((item, destination) => {
    if (destination.type === "column") {
      if (item.type === "newField") addField(item.kind, destination.position);
      if (item.type === "field") placeExisting(item.id, destination.position);
    } else if (destination.type === "palette") {
      const field = item.type === "field" ? byId.get(item.id) : undefined;
      if (field) removeFromLayout(field);
    } else {
      if (item.type === "newSection") insertSection(destination.index);
      if (item.type === "section") {
        const from = layout.sections.findIndex(({ id }) => id === item.id);
        changeLayout((current) =>
          reorderSection(current, from, destination.index - Number(from < destination.index)),
        );
      }
    }
  });

  function stageProperties(current: typeof draft, id: string, edit: FieldEdit) {
    const original = base.get(id);
    if (!original) return current;
    const { [id]: old, ...rest } = current.patch;
    const properties = { ...old?.properties, ...edit.properties };
    for (const key of Object.keys(properties) as (keyof typeof properties)[])
      if (JSON.stringify(properties[key]) === JSON.stringify(original[key])) delete properties[key];
    const combined = { ...old, ...edit, properties };
    if (properties.globalSet === undefined) delete combined.replaceValues;
    if (properties.globalSet) delete combined.setName;
    return {
      ...current,
      patch:
        Object.keys(properties).length || combined.renumber || combined.setName
          ? { ...rest, [id]: combined }
          : rest,
    };
  }

  function changeLabel(field: CustomizationField, label: string) {
    update((current) => {
      const created = current.create[field.id];
      return created
        ? { ...current, create: { ...current.create, [field.id]: { ...created, label } } }
        : stageProperties(current, field.id, { properties: { label } });
    }, field.id);
  }

  function toggleRequired(field: CustomizationField) {
    update((current) => {
      const required = !field.required;
      const created = current.create[field.id];
      return created
        ? { ...current, create: { ...current.create, [field.id]: { ...created, required } } }
        : stageProperties(current, field.id, { properties: { required } });
    }, field.id);
  }

  function remove(id: string, retire: boolean) {
    update((current) => {
      const { [id]: created, ...create } = current.create;
      const { [id]: _edit, ...patch } = current.patch;
      return {
        ...current,
        layout: withFieldRemoved(current.layout, id),
        ...(retire && created ? { create } : {}),
        ...(retire
          ? {
              patch,
              restore: current.restore.filter((candidate) => candidate !== id),
              retire:
                base.get(id)?.lifecycle === "active" ? [...current.retire, id] : current.retire,
            }
          : {}),
      };
    }, id);
  }

  function removeFromLayout(field: CustomizationField) {
    if (isCustomField(field.id)) removal.ask(field, base.get(field.id)?.lifecycle === "active");
    else remove(field.id, false);
  }

  function applyProperties(id: string, edited: FieldDraft, setName?: string) {
    update((current) => {
      const previous = sectionOf(current.layout, id);
      const next =
        previous === edited.section
          ? current.layout
          : edited.section
            ? withFieldPlaced(current.layout, id, edited.section)
            : withFieldRemoved(current.layout, id);
      const moved = { ...current, layout: next };
      if (!edited.field) return { ...moved, create: { ...current.create, [id]: edited } };
      const replaceValues = Object.fromEntries(
        Object.entries(edited.replace).filter(([, value]) => value),
      );
      return stageProperties(moved, id, {
        properties: changesOf(edited, edited.field),
        ...(Object.keys(replaceValues).length ? { replaceValues } : {}),
        ...(edited.renumber ? { renumber: true } : {}),
        ...(setName ? { setName } : {}),
      });
    }, id);
    setProperties(undefined);
    focusItem(id);
  }

  function showErrors(next: Record<string, string[]>) {
    setErrors(next);
    const order = layout.sections.flatMap((section) => [section.id, ...section.columns.flat()]);
    const first = [...order, ...Object.keys(next)].find((id) => id !== "customization" && next[id]);
    if (first) focusItem(first, true, "[data-layout-focus], [aria-invalid=true]");
  }

  async function save(close: boolean) {
    if (lock.current || !changed) return;
    setFailure(null);
    const invalid = draftIssues(draft, module, active, related, t);
    if (Object.keys(invalid).length) {
      showErrors(invalid);
      return;
    }
    lock.current = true;
    setSending(true);
    try {
      const result = await saveLayoutDraft(
        orgSlug,
        module,
        stored.revision,
        draftCommand(draft, active),
      );
      if (!result.ok || !result.savedLayout) {
        if (result.ok) setFailure({ message: text("saveError"), stale: false });
        else {
          showErrors(result.fields ?? {});
          setFailure({ message: result.message, stale: result.stale });
        }
        return;
      }
      const savedLayout = result.savedLayout.layout;
      const nextFields = [...result.savedLayout.fields];
      const nextRetired = [
        ...stored.retired.filter((field) => !draft.restore.includes(field.id)),
        ...stored.fields
          .filter((field) => draft.retire.includes(field.id))
          .map((field) => ({ ...field, lifecycle: "retired" as const })),
      ];
      const next = startDraft(savedLayout);
      setStored({ revision: result.revision, fields: nextFields, retired: nextRetired });
      setDraft(next);
      keep(next);
      setErrors({});
      setSaved(true);
      onSaved?.(savedLayout, result.revision, nextFields, nextRetired);
      await unsaved.settle();
      if (close) onCancel();
      startRefresh(() => router.refresh());
    } finally {
      lock.current = false;
      setSending(false);
    }
  }

  const leave = () => {
    if (!saving) leaveOpenForms(onCancel);
  };
  const heading = text("createRecord", { module: display.getModuleSingular(module) });
  const data: FieldEditorData = {
    revision: stored.revision,
    layout,
    fields: stored.fields,
    retired: stored.retired,
    closed,
    sets,
    health,
    related,
    users,
  };

  return (
    <DialogOverlay
      isOpen
      isKeyboardDismissDisabled
      placement="fullscreen"
      className="z-[45]! bg-surface"
      backdropClassName=""
    >
      <Modal className="h-full w-full outline-none">
        <Dialog aria-label={heading} className="h-full outline-none">
          <div ref={root} className="flex h-full flex-col" data-layout-editor>
            {unsaved.dialog}
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3 py-2 sm:px-5">
              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={text("back")}
                  onPress={leave}
                  isDisabled={saving}
                >
                  <ArrowLeft className="size-5" aria-hidden="true" />
                </Button>
                <span className="truncate font-semibold text-text">
                  {display.getModulePlural(module)}
                </span>
                <span aria-hidden="true" className="h-5 border-l border-border" />
                <LayoutActions
                  label={shown(layout)}
                  disabled={saving}
                  trigger={
                    <>
                      {shown(layout)} <ChevronDown aria-hidden="true" className="ml-1 size-4" />
                    </>
                  }
                >
                  {(close) =>
                    (layouts ?? [layout]).map((choice) => (
                      <button
                        key={choice.id}
                        type="button"
                        className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-surface-muted"
                        aria-current={choice.id === layout.id ? "true" : undefined}
                        onClick={() => {
                          close();
                          if (choice.id === layout.id) return;
                          leaveOpenForms(() => {
                            const next = startDraft(choice);
                            setDraft(next);
                            keep(next);
                            setErrors({});
                            setFailure(null);
                            setSaved(false);
                            lastPosition.current = null;
                          });
                        }}
                      >
                        {shown(choice)}
                      </button>
                    ))
                  }
                </LayoutActions>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onPress={leave} isDisabled={saving}>
                  {t("common.actions.cancel")}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onPress={() => void save(true)}
                  isDisabled={!changed || saving}
                >
                  {text("saveAndClose")}
                </Button>
                <Button size="sm" onPress={() => void save(false)} isDisabled={!changed || saving}>
                  {text(saving && !saved ? "saving" : "save")}
                </Button>
              </div>
            </header>
            {failure ? (
              <div
                role="alert"
                className="border-b border-error/30 bg-error/10 px-4 py-2 text-sm text-error"
              >
                <p>{failure.stale ? text("stale") : failure.message || text("saveError")}</p>
                {failure.stale ? (
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <p>{text("staleHelp")}</p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onPress={() => {
                        setFailure(null);
                        startRefresh(() => router.refresh());
                      }}
                    >
                      {t("settings.fieldEditor.refresh")}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : saved ? (
              <p
                role="status"
                className="border-b border-border px-4 py-2 text-sm text-success-hover"
              >
                {text("saved")}
              </p>
            ) : null}
            <div className="flex min-h-0 flex-1 flex-col min-[1024px]:flex-row">
              <LayoutPalette
                text={text}
                module={module}
                drag={drag}
                active={active}
                unused={unused}
                retired={removed}
                related={related}
                busy={saving}
                labelOf={labelOf}
                errors={errors}
                addField={addField}
                addSection={() => insertSection()}
                placeUnused={placeExisting}
              />
              <LayoutCanvas
                text={text}
                module={module}
                heading={heading}
                layout={layout}
                byId={byId}
                writableAddresses={writableAddresses}
                closed={closed}
                drag={drag}
                errors={errors}
                busy={saving}
                changeLayout={changeLayout}
                labelOf={labelOf}
                selectPosition={(position) => {
                  lastPosition.current = position;
                }}
                moveSection={(id, section) =>
                  changeLayout((current) => withFieldPlaced(current, id, section))
                }
                renameField={changeLabel}
                toggleRequired={toggleRequired}
                editField={(field, historyOnly) => {
                  const created = draft.create[field.id];
                  const section = sectionOf(layout, field.id);
                  const initial = created
                    ? { ...created, section }
                    : draftOf(field, section, timeZone);
                  setProperties({
                    id: field.id,
                    historyOnly,
                    initial:
                      historyOnly && !initial.historyTracking
                        ? {
                            ...initial,
                            historyTracking: {
                              enabled: true,
                              label: t("metadata.relatedLists.stageHistory"),
                              fields: [],
                            },
                          }
                        : initial,
                  });
                }}
                removeField={removeFromLayout}
                focusItem={focusItem}
              />
            </div>
            {properties ? (
              <LayoutProperties
                key={properties.id}
                orgSlug={orgSlug}
                module={module}
                id={properties.id}
                initial={properties.initial}
                historyOnly={properties.historyOnly}
                data={data}
                fields={active}
                onApply={(edited, setName) => applyProperties(properties.id, edited, setName)}
                onClose={() => {
                  if (properties.cancelCreation) remove(properties.id, true);
                  setProperties(undefined);
                }}
              />
            ) : null}
            {removal.pending ? (
              <LayoutRemoval
                pending={removal.pending}
                label={labelOf(removal.pending.field)}
                close={removal.close}
                confirm={() => {
                  if (removal.pending) remove(removal.pending.field.id, true);
                  removal.close();
                }}
              />
            ) : null}
          </div>
        </Dialog>
      </Modal>
    </DialogOverlay>
  );
}
