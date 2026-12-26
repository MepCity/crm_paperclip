"use client";

import type { TemplateView } from "@crm/core/canvas";
import {
  type CanvasPart,
  type EditorDefinition,
  FIELD_STATES,
  walkParts,
} from "@crm/core/canvas/model";
import {
  applyTemplateStyles,
  compatibleTemplateFields,
  type TemplateDraft,
  type TemplateStyleSpot,
  templateStyle,
  templateStyleDelta,
} from "@crm/core/canvas/template";
import { Check, Plus } from "lucide-react";
import { type MouseEvent, useEffect, useMemo, useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import { SubformField } from "@/components/records/subform/subform-field";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice } from "@/modules/automation-rules/controls";
import {
  associateCanvasTemplate,
  loadTemplateViews,
  publishCanvasTemplate,
  saveCanvasTemplateView,
  unsyncCanvasTemplate,
} from "./actions";
import type { ModuleLayout } from "./create-dialog";
import { StyleEditor } from "./editor/inspector";
import { partLabel } from "./editor/labels";
import type { ModuleFacts } from "./module-facts";
import { CanvasField } from "./render/pieces";
import { fixedStore } from "./render/store";
import { cssOf } from "./render/style";
import { CanvasSheet } from "./render/view";
import type { CanvasResult } from "./types";

export function AssociationPicker({
  layouts,
  associated,
  onClose,
  onPick,
  busy,
}: {
  layouts: readonly ModuleLayout[];
  associated: readonly Pick<TemplateView, "module" | "layoutId">[];
  onClose(): void;
  onPick(layouts: readonly ModuleLayout[]): void;
  busy: boolean;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const available = layouts.filter(
    (place) =>
      !associated.some((view) => view.module === place.module && view.layoutId === place.layoutId),
  );
  const chosen = available.filter((_, index) => picked[index]);
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="canvas-associate-title"
      onOpenChange={(open) => !open && onClose()}
    >
      <div className="ce-dialog">
        <h2 id="canvas-associate-title">{t("canvas.template.associate")}</h2>
        <fieldset className="max-h-80 space-y-2 overflow-auto">
          <legend className="sr-only">{t("canvas.template.associated")}</legend>
          {available.map((place, index) => (
            <label key={`${place.module}/${place.layoutId}`} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={picked[index] ?? false}
                onChange={(event) => setPicked({ ...picked, [index]: event.target.checked })}
              />
              {display.getModulePlural(place.module)} ·{" "}
              {place.layoutName ?? t("canvas.list.standardLayout")}
            </label>
          ))}
        </fieldset>
        <div className="ce-dialog-end">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button isPending={busy} isDisabled={!chosen.length} onPress={() => onPick(chosen)}>
            {t("canvas.template.proceed")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}

export function UnsyncDialog({
  name,
  onClose,
  onSave,
}: {
  name: string;
  onClose(): void;
  onSave(name: string): Promise<string | null>;
}) {
  const t = useUiTranslations();
  const [next, setNext] = useState(t("canvas.list.copyName", { name }).slice(0, 80));
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="canvas-unsync-title"
      onOpenChange={(open) => !open && onClose()}
    >
      <form
        className="ce-dialog"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const problem = await onSave(next);
          setBusy(false);
          if (problem) setProblem(problem);
          else onClose();
        }}
      >
        <h2 id="canvas-unsync-title">{t("canvas.template.unsync")}</h2>
        <p>{t("canvas.template.unsyncHint")}</p>
        <label className="ce-fields">
          {t("canvas.editor.name")}
          <input
            className="ce-input"
            value={next}
            maxLength={80}
            required
            onChange={(event) => setNext(event.target.value)}
          />
        </label>
        {problem && <p role="alert">{problem}</p>}
        <div className="ce-dialog-end">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isPending={busy} isDisabled={!next.trim()}>
            {t("canvas.template.unsync")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

export function TemplateMapping({
  orgSlug,
  id,
  revision,
  definition,
  facts,
  layouts,
  adding,
  setAdding,
  onRevision,
  onDirty,
  initialView,
  initialViews,
}: {
  orgSlug: string;
  id: string;
  revision: number;
  definition: EditorDefinition;
  facts: ModuleFacts;
  layouts: readonly ModuleLayout[];
  adding: boolean;
  setAdding(value: boolean): void;
  onRevision(revision: number): void;
  onDirty(dirty: boolean): void;
  initialView?: string;
  initialViews?: readonly TemplateView[];
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [views, setViews] = useState<readonly TemplateView[] | null>(initialViews ?? null);
  const [selected, setSelected] = useState<string | null>(initialView ?? null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [dirty, setDirtyState] = useState(false);
  const setDirty = (dirty: boolean) => {
    setDirtyState(dirty);
    onDirty(dirty);
  };
  const [unsync, setUnsync] = useState<{ view: TemplateView; disable: boolean } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision may change the saved mappings
  useEffect(() => {
    if (initialViews) return;
    let current = true;
    void loadTemplateViews(orgSlug, id)
      .then((result) => {
        if (!current) return;
        if (result.ok) setViews(result.value);
        else setProblem(result.message);
      })
      .catch(() => {
        if (current) setProblem(t("common.error"));
      });
    return () => {
      current = false;
    };
  }, [orgSlug, id, initialViews, revision, t]);

  const active = views?.find((view) => view.id === selected) ?? views?.[0];
  const run = async (work: () => Promise<CanvasResult<{ revision: number }>>) => {
    setBusy(true);
    setProblem(null);
    const result = await work().catch(() => null);
    setBusy(false);
    if (!result?.ok) return result?.fields?.definition?.[0] ?? result?.message ?? t("common.error");
    onRevision(result.value.revision);
    return null;
  };
  return (
    <div className="ce-template-map">
      <aside className="ce-left p-3">
        <div className="flex items-center justify-between gap-2">
          <h2>{t("canvas.template.associated")}</h2>
          <Button
            variant="icon"
            aria-label={t("canvas.template.associate")}
            isDisabled={busy || dirty}
            onPress={() => setAdding(true)}
          >
            <Plus aria-hidden size={17} />
          </Button>
        </div>
        {views?.map((view) => (
          <div key={view.id} className="flex items-center gap-2 py-1">
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={active?.id === view.id}
              isDisabled={busy || (dirty && active?.id !== view.id)}
              onPress={() => {
                setSelected(view.id);
                setDirty(false);
              }}
            >
              {display.getModulePlural(view.module)}
              {view.saved && <Check aria-hidden className="size-4 text-success" />}
              <span className="sr-only">
                {t(view.saved ? "canvas.template.saved" : "canvas.template.unsaved")}
              </span>
            </Button>
            {view.publishedName && (
              <Switch
                hideLabel
                label={t("canvas.list.enable", { name: display.getModulePlural(view.module) })}
                isSelected
                isDisabled={busy || dirty}
                onChange={() => setUnsync({ view, disable: true })}
              />
            )}
          </div>
        ))}
        <Button
          isDisabled={!views?.length || views.some((view) => !view.saved) || busy || dirty}
          onPress={async () => {
            const problem = await run(() => publishCanvasTemplate(orgSlug, id, revision));
            if (problem) setProblem(problem);
            else toast({ variant: "success", title: t("canvas.template.published") });
          }}
        >
          {t("canvas.template.publish")}
        </Button>
        {active?.publishedName && (
          <Button
            variant="secondary"
            isDisabled={busy || dirty}
            onPress={() => setUnsync({ view: active, disable: false })}
          >
            {t("canvas.template.unsync")}
          </Button>
        )}
      </aside>
      <div className="min-h-0 min-w-0 overflow-auto">
        {problem && (
          <p role="alert" className="ce-problem">
            {problem}
          </p>
        )}
        {active && (
          <MappedTemplate
            key={`${active.id}:${revision}:${active.saved}`}
            view={active}
            definition={definition}
            facts={facts}
            busy={busy}
            onDirty={() => setDirty(true)}
            onSave={async (draft) => {
              const error = await run(() =>
                saveCanvasTemplateView(orgSlug, id, revision, active.id, draft),
              );
              if (!error) {
                setViews(
                  (all) =>
                    all?.map((view) =>
                      view.id === active.id ? { ...view, saved: true, draft } : view,
                    ) ?? null,
                );
                setDirty(false);
              }
              setProblem(error);
            }}
          />
        )}
      </div>
      {adding && views && (
        <AssociationPicker
          layouts={layouts}
          associated={views}
          onClose={() => setAdding(false)}
          busy={busy}
          onPick={async (places) => {
            const error = await run(() => associateCanvasTemplate(orgSlug, id, revision, places));
            if (!error) setAdding(false);
            setProblem(error);
          }}
        />
      )}
      {unsync?.view.publishedName && (
        <UnsyncDialog
          name={unsync.view.publishedName}
          onClose={() => setUnsync(null)}
          onSave={(name) =>
            run(() =>
              unsyncCanvasTemplate(orgSlug, id, revision, unsync.view.id, name, unsync.disable),
            )
          }
        />
      )}
    </div>
  );
}

export function MappedTemplate({
  view,
  definition,
  facts,
  busy,
  onSave,
  onDirty,
}: {
  view: TemplateView;
  definition: EditorDefinition;
  facts: ModuleFacts;
  busy: boolean;
  onSave(draft: TemplateDraft): void;
  onDirty(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const language = useUiLanguage();
  const [draft, setDraft] = useState(view.draft);
  const [selected, setSelected] = useState(definition.root[0] ?? "");
  const [menu, setMenu] = useState<string | null>(null);
  const [styling, setStyling] = useState(false);
  const [highlight, setHighlight] = useState(false);
  const [spot, setSpot] = useState<"style" | "titleStyle" | "valueStyle" | "labelStyle">("style");
  const [state, setState] = useState<(typeof FIELD_STATES)[number]>("normal");
  const styleSpot: TemplateStyleSpot = spot === "valueStyle" ? state : spot;
  const update = (next: TemplateDraft) => {
    setDraft(next);
    onDirty();
  };
  const elements = useMemo(() => {
    const parts: CanvasPart[] = [];
    walkParts(definition, (part) => {
      if (part.type !== "sealed") parts.push(part);
    });
    return parts;
  }, [definition]);
  const store = useMemo(
    () =>
      fixedStore({
        ...definition,
        nodes: Object.fromEntries(
          Object.entries(definition.nodes).map(([id, part]) => [
            id,
            part.type === "sealed" ? part : applyTemplateStyles(part, draft),
          ]),
        ),
      }),
    [definition, draft],
  );
  const part = elements.find(({ id }) => id === selected);
  const mapping = menu ? draft.fields[menu] : undefined;
  const source =
    view.sourceFields.find((field) => field.apiName === mapping?.source) ?? mapping?.sourceInfo;
  const taken = new Set(
    Object.entries(draft.fields)
      .filter(([id]) => id !== menu)
      .map(([, field]) => field.target),
  );
  const options = source
    ? view.fields.filter(
        (field) => compatibleTemplateFields(source, field) && !taken.has(field.apiName),
      )
    : [];
  const fieldMenu = (id: string, field: string, label = "") => (
    <button
      type="button"
      className="ce-pick"
      onClick={() => {
        setSelected(id);
        setMenu(id);
      }}
      aria-label={t("canvas.template.mapField", { field })}
      onKeyDown={(event) => {
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          setMenu(id);
        }
      }}
    >
      {label ? `${label} ⋯` : "⋯"}
    </button>
  );
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_minmax(225px,280px)]">
      <div className="ce-scroll min-w-0 overflow-auto p-4">
        <CanvasSheet
          store={store}
          language={language}
          editing
          className="ce-mapped-sheet"
          rootProps={{
            onContextMenu: (event: MouseEvent<HTMLDivElement>) => {
              const id =
                event.target instanceof Element
                  ? event.target.closest<HTMLElement>("[data-part]")?.dataset.part
                  : undefined;
              if (id && draft.fields[id]) {
                event.preventDefault();
                setSelected(id);
                setMenu(id);
              }
            },
          }}
          parts={{
            field: (field) => {
              const mapped = view.fields.find(
                ({ apiName }) => apiName === draft.fields[field.id]?.target,
              );
              const label = mapped
                ? display.getFieldLabel(view.module, mapped)
                : t("canvas.template.na");
              return (
                <CanvasField
                  part={{ ...field, caption: undefined }}
                  label={label}
                  language={language}
                  empty={false}
                  editing
                  extras={fieldMenu(field.id, partLabel(field, facts, t, language))}
                >
                  {mapped && (
                    <div inert style={cssOf({ ...field.valueStyle, ...field.states?.normal })}>
                      {mapped.subform ? (
                        <SubformField
                          field={mapped}
                          title={label}
                          value={null}
                          errors={{}}
                          onChange={() => {}}
                          disabled
                        />
                      ) : (
                        <FieldInput field={mapped} value={null} hideLabel onChange={() => {}} />
                      )}
                    </div>
                  )}
                </CanvasField>
              );
            },
            button: () => null,
            image: () => null,
            sealed: ({ id }) => {
              const mapped = draft.fields[id];
              const label = mapped?.target
                ? (view.fields.find(({ apiName }) => apiName === mapped.target)?.label ??
                  t("canvas.template.na"))
                : t("canvas.template.na");
              return mapped?.sourceInfo ? fieldMenu(id, mapped.sourceInfo.label, label) : label;
            },
          }}
          partDecoration={(id) =>
            highlight && Object.keys(draft.styles[id] ?? {}).length
              ? "ce-style-override"
              : undefined
          }
        />
      </div>
      <aside className="ce-right ce-fields p-3">
        <Choice
          label={t("canvas.editor.layers")}
          value={selected}
          options={elements.map((part) => ({
            id: part.id,
            label: partLabel(part, facts, t, language),
          }))}
          onChange={(id) => {
            setSelected(id);
            setSpot("style");
          }}
        />
        {part && (
          <Switch
            label={t("canvas.template.hide")}
            isDisabled={part.hidden === true}
            isSelected={part.hidden === true || draft.hidden.includes(part.id)}
            onChange={(hidden) =>
              update({
                ...draft,
                hidden: hidden
                  ? [...draft.hidden, part.id]
                  : draft.hidden.filter((id) => id !== part.id),
              })
            }
          />
        )}
        <Button variant="secondary" aria-pressed={styling} onPress={() => setStyling(!styling)}>
          {t("canvas.template.editStyle")}
        </Button>
        {styling && (
          <>
            <Switch
              label={t("canvas.template.highlight")}
              isSelected={highlight}
              onChange={setHighlight}
            />
            {part && (
              <>
                <Choice
                  label={t("canvas.style.of")}
                  value={spot}
                  options={(part.type === "field"
                    ? (["style", "valueStyle", "labelStyle"] as const)
                    : part.type === "section"
                      ? (["style", "titleStyle"] as const)
                      : (["style"] as const)
                  ).map((id) => ({ id, label: t(`canvas.spots.${id}`) }))}
                  onChange={(id) => setSpot(id as typeof spot)}
                />
                {part.type === "field" && spot === "valueStyle" && (
                  <Choice
                    label={t("canvas.form.state")}
                    value={state}
                    options={FIELD_STATES.map((id) => ({
                      id,
                      label: t(`canvas.form.states.${id}`),
                    }))}
                    onChange={(id) => setState(id as typeof state)}
                  />
                )}
                <StyleEditor
                  style={templateStyle(applyTemplateStyles(part, draft), styleSpot)}
                  size={spot === "style"}
                  onChange={(style) => {
                    const delta = templateStyleDelta(templateStyle(part, styleSpot), style ?? {});
                    const styles = { ...draft.styles };
                    const changed = { ...styles[part.id] };
                    if (delta.unset.length || Object.keys(delta.set).length)
                      changed[styleSpot] = delta;
                    else delete changed[styleSpot];
                    if (Object.keys(changed).length) styles[part.id] = changed;
                    else delete styles[part.id];
                    update({ ...draft, styles });
                  }}
                />
                <Button
                  variant="secondary"
                  isDisabled={!draft.styles[part.id]}
                  onPress={() =>
                    update({
                      ...draft,
                      styles: Object.fromEntries(
                        Object.entries(draft.styles).filter(([id]) => id !== part.id),
                      ),
                    })
                  }
                >
                  {t("canvas.template.restoreStyle")}
                </Button>
              </>
            )}
            <Button
              variant="secondary"
              isDisabled={!Object.keys(draft.styles).length}
              onPress={() => update({ ...draft, styles: {} })}
            >
              {t("canvas.template.restoreAll")}
            </Button>
          </>
        )}
        <Button isPending={busy} onPress={() => onSave(draft)}>
          {t("canvas.template.save", { module: display.getModulePlural(view.module) })}
        </Button>
      </aside>
      {menu && mapping && (
        <TopAlignedModal
          isOpen
          aria-labelledby="canvas-map-field-title"
          onOpenChange={(open) => !open && setMenu(null)}
        >
          <div className="ce-dialog">
            <h2 id="canvas-map-field-title">
              {t("canvas.template.mapField", { field: source?.label ?? t("canvas.template.na") })}
            </h2>
            <Choice
              label={t("canvas.template.destination")}
              value={mapping.target ?? ""}
              options={[
                { id: "", label: t("canvas.template.na") },
                ...options.map((field) => ({
                  id: field.apiName,
                  label: display.getFieldLabel(view.module, field),
                })),
              ]}
              onChange={(target) => {
                update({
                  ...draft,
                  fields: { ...draft.fields, [menu]: { ...mapping, target: target || null } },
                });
                setMenu(null);
              }}
            />
            <Button variant="secondary" onPress={() => setMenu(null)}>
              {t("common.actions.close")}
            </Button>
          </div>
        </TopAlignedModal>
      )}
    </div>
  );
}
