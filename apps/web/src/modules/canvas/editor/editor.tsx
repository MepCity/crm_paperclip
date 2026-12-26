"use client";

import type { TemplateView } from "@crm/core/canvas";
import type { Draft } from "@crm/core/canvas/build";
import { CANVAS_LIMITS, type CanvasPlace, type EditorDefinition } from "@crm/core/canvas/model";
import {
  Blocks,
  Database,
  Eye,
  Layers,
  Redo2,
  TriangleAlert,
  Undo2,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type PointerEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button as TriggerButton } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Menu, MenuGroup, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUnsavedWork } from "@/lib/api/client/unsaved-work";
import { ComponentForm } from "@/modules/home/component-form";
import { ComponentPalette, type NewHomeComponent } from "@/modules/home/component-palette";
import { createCanvas, loadCanvas, saveCanvas } from "../actions";
import type { ModuleLayout } from "../create-dialog";
import { DesignedHome } from "../designed-home";
import { download, toFile } from "../file";
import { FullScreen } from "../full-screen";
import { OpenHomeSharing } from "../home-sharing";
import type { ModuleFacts } from "../module-facts";
import { useSampleParts, useSampleRecords } from "../sample";
import { TemplateMapping } from "../template-mapping";
import type { CanvasResult, People, SavedCanvas, StaleSave } from "../types";
import { VersionsDialog } from "../versions-dialog";
import { contrastProblems } from "./contrast-check";
import { TextBox } from "./controls";
import { Inspector } from "./inspector";
import { partLabel } from "./labels";
import { Item, LeftPanel, type LeftTab } from "./left-panel";
import { type DragStart, Stage } from "./stage";
import { EditorStore } from "./store";
import { clipOf, slotFor, typeOf } from "./tree";
import { useEditorKeys } from "./use-editor-keys";

export interface EditorDesign {
  /** Null until it is saved for the first time. */
  id: string | null;
  revision: number;
  name: string;
  place: CanvasPlace;
  definition: EditorDefinition;
}
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
const WIDTHS = { full: null, tablet: 768, split: 460 } as const;
const TABS: readonly { id: LeftTab; Icon: typeof Database }[] = [
  { id: "data", Icon: Database },
  { id: "components", Icon: Blocks },
  { id: "layers", Icon: Layers },
  { id: "rules", Icon: Workflow },
];

export function CanvasEditor({
  orgSlug,
  design,
  facts,
  people,
  openRule,
  layouts = [],
  mode,
  initialView,
  initialViews,
}: {
  orgSlug: string;
  design: EditorDesign;
  facts: ModuleFacts;
  people: People;
  openRule?: string;
  layouts?: readonly ModuleLayout[];
  mode?: string;
  initialView?: string;
  initialViews?: readonly TemplateView[];
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const { place } = design;
  const [store] = useState(
    () =>
      new EditorStore(
        design.definition,
        { kind: place.kind, listStyle: place.listStyle },
        design.id === null,
      ),
  );
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const { definition, selected, canUndo, canRedo } = snapshot;
  const [stored, setStored] = useState({
    id: design.id,
    revision: design.revision,
    name: design.name,
  });
  const [name, setName] = useState(design.name);
  const [tab, setTab] = useState<LeftTab>(openRule ? "rules" : "data");
  const [zoom, setZoom] = useState(1);
  const [preview, setPreview] = useState(mode === "preview");
  const [mapping, setMapping] = useState(mode === "mapping" || mode === "associate");
  const [adding, setAdding] = useState(mode === "associate");
  const [askModules, setAskModules] = useState(false);
  const [mappingDirty, setMappingDirty] = useState(false);
  const [leaveMapping, setLeaveMapping] = useState(false);
  const [share, setShare] = useState(false);
  const [homeItem, setHomeItem] = useState<NewHomeComponent | null>(null);
  const [width, setWidth] = useState<keyof typeof WIDTHS>("full");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [stale, setStale] = useState<StaleSave | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [versions, setVersions] = useState(false);
  const [said, setSaid] = useState("");
  const dragRef = useRef<((start: DragStart, event: PointerEvent) => void) | null>(null);
  const records = useSampleRecords(place.module, place.kind === "list" ? 4 : 1);
  const rows = useSampleParts(facts, records, place.kind);
  const dirty = snapshot.dirty || name !== stored.name;
  useUnsavedWork(dirty || mappingDirty);
  useEffect(() => {
    if (!dirty && !mappingDirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty, mappingDirty]);

  // Reading three hundred colours may lag behind the pointer; the sheet may not.
  const settled = useDeferredValue(definition);
  const problems = useMemo(() => contrastProblems(settled), [settled]);
  const label = useCallback(
    (id: string | null) => {
      const part = id ? store.get().nodes[id] : undefined;
      return part ? partLabel(part, facts, t, language) : "";
    },
    [facts, language, store, t],
  );

  const add = useCallback(
    (draft: Draft, text: string) => {
      const source = clipOf([draft]);
      const type = typeOf(source);
      if (!type) return;
      const slot = slotFor(store.get(), store.kind, type, store.snapshot().selected);
      const id = store.insert(source, slot);
      setSaid(t(id ? "canvas.said.added" : "canvas.said.refused", { name: text }));
    },
    [store, t],
  );
  const onDropped = useCallback(
    (text: string, done: boolean) =>
      setSaid(t(done ? "canvas.said.placed" : "canvas.said.refused", { name: text })),
    [t],
  );

  const accept = ({ id, name: savedName, revision }: SavedCanvas, sent: EditorDefinition) => {
    store.markSaved(sent);
    setStored({ id, revision, name: savedName });
    setName((now) => (now.trim() === savedName ? savedName : now));
    setStale(null);
    window.history.replaceState(null, "", `/crm/${orgSlug}/settings/canvas/${id}`);
  };
  /** `over` saves on top of the version somebody else stored; `copy` makes a design of its own. */
  const save = async (how: { over?: number; copy?: string } = {}) => {
    if (busy) return;
    const sent = store.get();
    const wanted = (how.copy ?? name).trim();
    if (!wanted) {
      setProblem(t("canvas.editor.needsName"));
      return;
    }
    setBusy(true);
    setProblem(null);
    const failed = (): CanvasResult<SavedCanvas> => ({ ok: false, message: t("common.error") });
    const { id, revision } = stored;
    const result = await (id === null || how.copy !== undefined
      ? createCanvas(orgSlug, {
          place,
          name: wanted,
          definition: sent,
          ...(id ? { from: id } : {}),
        })
      : saveCanvas(orgSlug, id, how.over ?? revision, {
          definition: sent,
          ...(wanted === stored.name ? {} : { name: wanted }),
        })
    ).catch(failed);
    setBusy(false);
    if (result.ok) {
      if (how.copy !== undefined) setName(result.value.name);
      accept(result.value, sent);
      if (!id && place.kind === "templates") setAskModules(true);
      toast({ variant: "success", title: t("canvas.editor.saved") });
    } else if (result.stale) setStale(result.stale);
    else setProblem(result.fields?.name?.[0] ?? result.message);
  };
  const openTheirs = async () => {
    if (!stored.id) return;
    setBusy(true);
    const result = await loadCanvas(orgSlug, stored.id).catch(() => null);
    setBusy(false);
    if (!result?.ok) {
      setProblem(result?.message ?? t("common.error"));
      return;
    }
    // One step back brings the own work here again.
    store.replace(result.value.definition);
    accept(result.value, result.value.definition);
    setName(result.value.name);
  };
  const close = () => {
    router.push(`/crm/${orgSlug}/settings/canvas?tab=${place.kind}`);
    router.refresh();
  };

  const { onKeyDown, onWindowKeyDown } = useEditorKeys({
    ...{ store, selected, label, setSaid },
    save: () => void save(),
    leavePreview: preview ? () => setPreview(false) : null,
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of the choice is what is told
  useEffect(() => {
    if (selected) setSaid(t("canvas.said.chosen", { name: label(selected) }));
  }, [selected]);

  const empty = definition.root.length === 0;
  const template = place.kind === "templates";
  const home = place.kind === "home";
  const step = ZOOMS.indexOf(zoom);
  const weak = problems[0];
  const sheet = (
    <div className="ce-main" data-preview={preview || undefined}>
      {preview ? null : (
        <>
          <nav className="ce-rail" aria-label={t("canvas.editor.panels")}>
            {TABS.filter(({ id }) => !home || id !== "rules").map(({ id, Icon }) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
                <Icon aria-hidden width={18} height={18} />
                {t(`canvas.editor.${id}`)}
              </button>
            ))}
          </nav>
          <aside className="ce-left" aria-label={t(`canvas.editor.${tab}`)}>
            <LeftPanel
              store={store}
              facts={facts}
              listStyle={place.listStyle}
              tab={tab}
              onAdd={add}
              dragRef={dragRef}
              onKeyDown={onKeyDown}
              openRule={openRule}
              homeData={
                home ? (
                  <ComponentPalette
                    orgSlug={orgSlug}
                    compact
                    canvas
                    isFull={
                      Object.values(definition.nodes).filter(({ type }) => type === "homeComponent")
                        .length >= 20
                    }
                    onAdd={(component) => setHomeItem(component)}
                    renderItem={(component, label) => (
                      <Item
                        label={label}
                        dragRef={dragRef}
                        onAdd={add}
                        draft={() => ({
                          type: "homeComponent",
                          name: label.slice(0, 60),
                          component: { ...component, id: "new" },
                        })}
                      />
                    )}
                  />
                ) : undefined
              }
            />
          </aside>
        </>
      )}
      {home && preview ? (
        <div
          className="overflow-auto"
          style={{ width: WIDTHS[width] ?? undefined, marginInline: "auto" }}
        >
          <DesignedHome orgSlug={orgSlug} definition={definition} preview />
        </div>
      ) : (
        <Stage
          store={store}
          facts={facts}
          rows={rows}
          listStyle={place.listStyle}
          zoom={zoom}
          width={preview ? WIDTHS[width] : null}
          preview={preview}
          onKeyDown={onKeyDown}
          onDropped={onDropped}
          dragRef={dragRef}
        />
      )}
      {preview ? null : (
        <aside className="ce-right" aria-label={t("canvas.editor.inspector")}>
          <Inspector
            store={store}
            part={selected ? definition.nodes[selected] : undefined}
            facts={facts}
            listStyle={place.listStyle}
            problems={problems}
          />
        </aside>
      )}
    </div>
  );
  return (
    <FullScreen onKeyDown={mapping ? undefined : onWindowKeyDown}>
      <header className="ce-top">
        <span className="ce-badge">
          {t(place.listStyle ? `canvas.styles.${place.listStyle}` : `canvas.kinds.${place.kind}`)}
          {home ? null : ` · ${display.getModulePlural(place.module)}`}
        </span>
        {!mapping && (
          <div className="ce-tools">
            <IconButton label={t("canvas.editor.undo")} off={!canUndo} onClick={() => store.undo()}>
              <Undo2 aria-hidden />
            </IconButton>
            <IconButton label={t("canvas.editor.redo")} off={!canRedo} onClick={() => store.redo()}>
              <Redo2 aria-hidden />
            </IconButton>
            <IconButton
              label={t("canvas.editor.zoomOut")}
              off={step <= 0}
              onClick={() => setZoom(ZOOMS[step - 1] ?? zoom)}
            >
              <ZoomOut aria-hidden />
            </IconButton>
            <button
              type="button"
              className="ce-zoom"
              onClick={() => setZoom(1)}
              aria-label={t("canvas.editor.zoomReset")}
            >
              {Math.round(zoom * 100)}%
            </button>
            <IconButton
              label={t("canvas.editor.zoomIn")}
              off={step >= ZOOMS.length - 1}
              onClick={() => setZoom(ZOOMS[step + 1] ?? zoom)}
            >
              <ZoomIn aria-hidden />
            </IconButton>
            <button
              type="button"
              className="ce-preview"
              aria-pressed={preview}
              onClick={() => setPreview(!preview)}
            >
              <Eye aria-hidden /> {t("canvas.editor.preview")}
            </button>
            {preview && place.kind !== "print" ? (
              <select
                aria-label={t("canvas.editor.previewWidth")}
                value={width}
                onChange={(event) => setWidth(event.target.value as keyof typeof WIDTHS)}
              >
                {(Object.keys(WIDTHS) as (keyof typeof WIDTHS)[]).map((id) => (
                  <option key={id} value={id}>
                    {t(`canvas.widths.${id}`)}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        )}
        {weak && !mapping ? (
          <button
            type="button"
            className="ce-weak"
            onClick={() => {
              setPreview(false);
              store.select(weak.id);
            }}
          >
            <TriangleAlert aria-hidden /> {t("canvas.contrast.count", { count: problems.length })}
          </button>
        ) : null}
        {mapping ? (
          <span className="ce-mapped-name">{stored.name}</span>
        ) : (
          <input
            className="ce-name"
            aria-label={t("canvas.editor.name")}
            placeholder={t("canvas.editor.name")}
            maxLength={CANVAS_LIMITS.name}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
        {!mapping && (
          <Button
            size="sm"
            isDisabled={(!template && !home && empty) || !dirty}
            isPending={busy}
            onPress={() => void save()}
          >
            {t("common.actions.save")}
          </Button>
        )}
        {home && stored.id && (
          <Button size="sm" variant="secondary" isDisabled={dirty} onPress={() => setShare(true)}>
            {t("homePages.shareTitle")}
          </Button>
        )}
        <MenuTrigger>
          <TriggerButton className="ce-more" aria-label={t("records.actions.moreOptions")}>
            ⋯
          </TriggerButton>
          <Menu aria-label={t("records.actions.moreOptions")}>
            <MenuGroup>
              <MenuItem id="versions" isDisabled={!stored.id} onAction={() => setVersions(true)}>
                {t("canvas.versions.title")}
              </MenuItem>
              <MenuItem
                id="export"
                isDisabled={empty}
                onAction={() => download(toFile(place, name || "canvas", store.get()), name)}
              >
                {t("canvas.list.export")}
              </MenuItem>
            </MenuGroup>
          </Menu>
        </MenuTrigger>
        <IconButton
          label={t("common.actions.close")}
          onClick={() => ((dirty && !empty) || mappingDirty ? setLeaving(true) : close())}
        >
          <X aria-hidden />
        </IconButton>
      </header>
      {problem ? (
        <p role="alert" className="ce-problem">
          {problem}
        </p>
      ) : null}
      {template && stored.id ? (
        <Tabs
          className="ce-template-tabs"
          selectedKey={mapping ? "mapping" : "template"}
          onSelectionChange={(key) => {
            if (key === "template" && mappingDirty) setLeaveMapping(true);
            else setMapping(key === "mapping");
          }}
        >
          <TabList aria-label={t("canvas.kinds.templates")}>
            <Tab id="template">{t("canvas.template.editor")}</Tab>
            <Tab id="mapping" isDisabled={dirty}>
              {t("canvas.template.mapping")}
            </Tab>
          </TabList>
          <TabPanel id="template" className="ce-template-panel">
            {sheet}
          </TabPanel>
          <TabPanel id="mapping" className="ce-template-panel">
            <TemplateMapping
              orgSlug={orgSlug}
              id={stored.id}
              revision={stored.revision}
              definition={definition}
              facts={facts}
              layouts={layouts}
              adding={adding}
              setAdding={setAdding}
              initialView={initialView}
              initialViews={stored.revision === design.revision ? initialViews : undefined}
              onDirty={setMappingDirty}
              onRevision={(revision) => setStored((current) => ({ ...current, revision }))}
            />
          </TabPanel>
        </Tabs>
      ) : (
        sheet
      )}
      {leaveMapping && (
        <ConfirmDialog
          isOpen
          title={t("canvas.leave.title")}
          message={t("canvas.leave.message")}
          confirmLabel={t("canvas.leave.confirm")}
          cancelLabel={t("canvas.leave.stay")}
          tone="danger"
          onOpenChange={(open) => !open && setLeaveMapping(false)}
          onConfirm={() => {
            setMappingDirty(false);
            setMapping(false);
            setLeaveMapping(false);
          }}
        />
      )}
      {homeItem && (
        <ComponentForm
          component={homeItem}
          onClose={() => setHomeItem(null)}
          onApply={(component) => {
            add(
              { type: "homeComponent", component: { ...component, id: "new" } },
              component.title || t("canvas.parts.homeComponent"),
            );
            setHomeItem(null);
          }}
        />
      )}
      {share && stored.id && (
        <OpenHomeSharing
          orgSlug={orgSlug}
          id={stored.id}
          onClose={() => setShare(false)}
          onSaved={(result) => {
            accept(result, definition);
            setName(result.name);
            setShare(false);
          }}
        />
      )}
      {askModules && (
        <ConfirmDialog
          isOpen
          title={t("canvas.template.associate")}
          message={t("canvas.template.ask")}
          confirmLabel={t("canvas.template.yes")}
          cancelLabel={t("canvas.template.later")}
          onOpenChange={(open) => !open && setAskModules(false)}
          onConfirm={() => {
            setAskModules(false);
            setMapping(true);
            setAdding(true);
          }}
        />
      )}
      <p id="canvas-editor-help" className="sr-only">
        {t("canvas.editor.help")}
      </p>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
      {leaving ? (
        <ConfirmDialog
          isOpen
          title={t("canvas.leave.title")}
          message={t("canvas.leave.message")}
          confirmLabel={t("canvas.leave.confirm")}
          cancelLabel={t("canvas.leave.stay")}
          tone="danger"
          onOpenChange={(open) => !open && setLeaving(false)}
          onConfirm={close}
        />
      ) : null}
      {stale ? (
        <StaleDialog
          stale={stale}
          who={stale.savedBy ? people[stale.savedBy] : undefined}
          name={name}
          busy={busy}
          onCopy={(copy) => void save({ copy })}
          onOpen={() => void openTheirs()}
          onOver={() => void save({ over: stale.revision })}
          onClose={() => setStale(null)}
        />
      ) : null}
      {versions && stored.id ? (
        <VersionsDialog
          orgSlug={orgSlug}
          id={stored.id}
          people={people}
          current={stored.revision}
          onClose={() => setVersions(false)}
          restoreLabel={t("canvas.versions.bring")}
          onChoose={(old) => {
            store.replace(old);
            setVersions(false);
          }}
        />
      ) : null}
    </FullScreen>
  );
}

export function IconButton({
  label,
  off,
  onClick,
  children,
}: {
  label: string;
  off?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="ce-tool"
      aria-label={label}
      title={label}
      disabled={off}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Somebody else saved first. Nothing is lost whatever is chosen here. */
function StaleDialog({
  stale,
  who,
  name,
  busy,
  onCopy,
  onOpen,
  onOver,
  onClose,
}: {
  stale: StaleSave;
  who: string | undefined;
  name: string;
  busy: boolean;
  onCopy: (name: string) => void;
  onOpen: () => void;
  onOver: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const [copy, setCopy] = useState(() =>
    t("canvas.stale.copyName", { name }).slice(0, CANVAS_LIMITS.name),
  );
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => !open && onClose()}
      aria-labelledby="canvas-stale-title"
      panelStyle={{ width: "min(560px, 94vw)" }}
    >
      <div className="ce-dialog canvas-editor-form">
        <h2 id="canvas-stale-title">{t("canvas.stale.title")}</h2>
        <p>
          {t("canvas.stale.message", {
            who: who ?? t("canvas.stale.somebody"),
            when: new Date(stale.savedAt).toLocaleString(language === "tr" ? "tr-TR" : "en-GB"),
          })}
        </p>
        <section>
          <TextBox
            label={t("canvas.stale.copy")}
            value={copy}
            maxLength={CANVAS_LIMITS.name}
            onChange={setCopy}
          />
          <Button size="sm" isDisabled={busy || !copy.trim()} onPress={() => onCopy(copy)}>
            {t("canvas.stale.saveCopy")}
          </Button>
        </section>
        <section>
          <p>{t("canvas.stale.openHint")}</p>
          <Button size="sm" variant="secondary" isDisabled={busy} onPress={onOpen}>
            {t("canvas.stale.open")}
          </Button>
        </section>
        <section>
          <p>{t("canvas.stale.overHint")}</p>
          <Button size="sm" variant="secondary" isDisabled={busy} onPress={onOver}>
            {t("canvas.stale.over")}
          </Button>
        </section>
        <div className="ce-dialog-end">
          <Button variant="secondary" onPress={onClose}>
            {t("canvas.stale.back")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
