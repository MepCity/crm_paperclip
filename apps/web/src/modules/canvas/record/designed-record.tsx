"use client";

import { prune } from "@crm/core/canvas/access";
import type { CanvasBlock, CanvasDefinition, CanvasPart } from "@crm/core/canvas/model";
import { canvasState, shownByRule } from "@crm/core/canvas/rules";
import type { FormatOptions } from "@crm/core/format";
import type { FieldDefinition, RecordData } from "@crm/core/records";
import {
  cloneElement,
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useMemo,
} from "react";
import type { BusinessCardField } from "@/components/records/detail/business-card";
import { DetailFieldRow } from "@/components/records/detail/detail-field-row";
import type { DetailFieldEntry, DetailSection } from "@/components/records/detail/details-card";
import type { RecordHeaderProps } from "@/components/records/detail/record-header";
import {
  RecordPageFrame,
  type RecordPageFrameProps,
} from "@/components/records/detail/record-page-frame";
import { RelatedListCard } from "@/components/records/detail/related-list-card";
import { Button } from "@/components/ui/button";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useCurrentUserId } from "@/lib/preferences";
import type { RelatedListBodyContext, RelatedListDefinition } from "@/modules/types";
import { type CanvasAction, CanvasButton } from "../render/action";
import { CanvasField, CanvasPortrait } from "../render/pieces";
import { fixedStore } from "../render/store";
import { type CanvasParts, CanvasSheet } from "../render/view";
import type { RecordCanvas } from "./use-record-canvas";

const ofType = <T extends CanvasPart["type"]>(definition: CanvasDefinition, type: T) =>
  Object.values(definition.nodes).filter(
    (part): part is Extract<CanvasPart, { type: T }> => part.type === type && !part.hidden,
  );
const placesBlock = (definition: CanvasDefinition, block: CanvasBlock) =>
  ofType(definition, "block").some((part) => part.block === block);

/** What the frame of the page hands to the parts inside: already cut to the person's rights. */
interface PagePieces {
  header: RecordHeaderProps;
  actions: ReadonlyMap<string, CanvasAction>;
  tabs: ReadonlyMap<string, ReactNode>;
}
const PageContext = createContext<PagePieces | null>(null);

type FrameProps = Omit<RecordPageFrameProps, "header"> & {
  header: ReactElement<RecordHeaderProps>;
};

/**
 * The frame of the record page. With a design it leaves the arrangement to it: no related list
 * rail, no tab for what lies on the sheet, no second copy of a placed button. What the design does
 * not place stays in the header, so nothing gets out of reach.
 */
export function DesignedRecordFrame({ canvas, ...props }: FrameProps & { canvas: RecordCanvas }) {
  const t = useUiTranslations();
  const { design, standard, setStandard } = canvas;
  if (!design) return <RecordPageFrame {...props} />;
  const change = (
    <span className="canvas-switch flex items-center gap-3">
      {standard ? props.tabRowEnd : null}
      <Button variant="ghost" size="compact" onPress={() => setStandard(!standard)}>
        {t(standard ? "canvas.page.designed" : "canvas.page.standard")}
      </Button>
    </span>
  );
  if (standard) return <RecordPageFrame {...props} tabRowEnd={change} />;

  const { definition } = design;
  const header = props.header.props;
  const actions = new Map<string, CanvasAction>();
  for (const { items } of header.menuGroups ?? [])
    for (const { id, label, onAction, isDisabled, laterModule } of items)
      actions.set(String(id), {
        id: String(id),
        label,
        onPress: onAction,
        isDisabled,
        laterModule,
      });
  for (const { id, label, href, onPress, menu, isDisabled, laterModule } of header.commands ?? [])
    actions.set(id, { id, label, href, onPress, menu, isDisabled, laterModule });
  const { customButtons } = header;
  for (const button of customButtons?.buttons ?? []) actions.set(button.id, button);
  const placed = new Set(ofType(definition, "button").map((part) => part.action));
  const tabs = new Map(props.tabs.map((tab) => [tab.id, tab.content]));
  return (
    <PageContext.Provider value={{ header, actions, tabs }}>
      <RecordPageFrame
        {...props}
        header={cloneElement(props.header, {
          commands: header.commands?.filter((command) => !placed.has(command.id)),
          customButtons: customButtons && {
            ...customButtons,
            buttons: customButtons.buttons.filter((button) => !placed.has(button.id)),
          },
          tagsContent: placesBlock(definition, "tags") ? undefined : header.tagsContent,
        })}
        relatedEntries={[]}
        relatedRailVisible={false}
        onRailVisibleChange={undefined}
        railControl={undefined}
        sidePanel={undefined}
        tabs={props.tabs.filter(
          ({ id }) => !(id === "timeline" || id === "feeds") || !placesBlock(definition, id),
        )}
        tabRowEnd={change}
      />
    </PageContext.Provider>
  );
}

export interface DesignedCardsProps {
  canvas: RecordCanvas;
  record: RecordData;
  /** The fields of the module as the page shows them, without those a layout rule hides. */
  fields: readonly FieldDefinition[];
  businessFields: readonly BusinessCardField[];
  sections: readonly DetailSection[];
  relatedLists: readonly RelatedListDefinition[];
  relatedContext: RelatedListBodyContext;
  ownerNames: Readonly<Record<string, string>>;
  format: FormatOptions;
  /** Pieces of the standard page; null when the record has none. */
  blocks: Partial<Record<CanvasBlock, ReactNode>>;
  /** The standard cards. */
  children: ReactNode;
}

/** The cards of the overview: as the design lays them out, or the standard ones. */
export function DesignedCards(props: DesignedCardsProps) {
  const { design, standard } = props.canvas;
  return design && !standard ? (
    <Designed {...props} definition={design.definition} />
  ) : (
    props.children
  );
}

function Designed({
  definition,
  record,
  fields,
  businessFields,
  sections,
  relatedLists,
  relatedContext,
  ownerNames,
  format,
  blocks,
}: DesignedCardsProps & { definition: CanvasDefinition }) {
  const language = useUiLanguage();
  const userId = useCurrentUserId() ?? "";
  const page = useContext(PageContext);
  // The standard page knows more of some fields: a suffix, a call button, the time of a change.
  const entries = new Map<string, Partial<DetailFieldEntry> & BusinessCardField>(
    fields.map((field) => [field.apiName, { field, value: record.fields[field.apiName] ?? null }]),
  );
  for (const entry of [...businessFields, ...sections.flatMap((section) => section.fields)])
    entries.set(entry.field.apiName, { ...entries.get(entry.field.apiName), ...entry });
  const lists = new Map(relatedLists.map((list) => [list.id, list]));
  const lines = sections.filter((section) => section.node);
  const pieces: Partial<Record<CanvasBlock, ReactNode>> = {
    ...blocks,
    title: page ? <Title header={page.header} /> : null,
    tags: page?.header.tagsContent,
    timeline: page?.tabs.get("timeline"),
    feeds: page?.tabs.get("feeds"),
    lines: lines.length ? (
      <div className="flex flex-col gap-3">
        {lines.map((section, index) => (
          <section key={section.id ?? index} aria-label={section.title}>
            <h3 className="canvas-section-title mb-2">{section.title}</h3>
            {section.node}
          </section>
        ))}
      </div>
    ) : null,
  };

  const has = (part: CanvasPart): boolean => {
    switch (part.type) {
      case "field":
        return entries.has(part.field);
      case "related":
        return lists.has(part.list);
      case "button":
        return page?.actions.has(part.action) ?? false;
      case "block":
        return Boolean(pieces[part.block]);
      default:
        return true;
    }
  };
  // What there is to show changes with the record, the parts themselves do not.
  const present = Object.values(definition.nodes)
    .filter(has)
    .map((part) => part.id)
    .join();
  const store = useMemo(() => {
    const ids = new Set(present.split(","));
    return fixedStore({
      ...definition,
      ...prune(definition, (part) => (ids.has(part.id) ? part : null)),
    });
  }, [definition, present]);
  const state = canvasState(
    definition,
    record,
    { userId, now: new Date(), timeZone: format.timeZone },
    new Map(fields.map((field) => [field.apiName, field])),
  );

  const parts: CanvasParts = {
    field: (part) => {
      const entry = entries.get(part.field);
      return entry ? (
        <DetailFieldRow
          {...entry}
          layout="business"
          ownerNames={ownerNames}
          format={format}
          frame={({ label, value, extras, editing, empty }) => (
            <CanvasField
              part={part}
              label={label}
              language={language}
              editing={editing}
              empty={empty}
              extras={extras}
            >
              {value}
            </CanvasField>
          )}
        />
      ) : null;
    },
    related: (part) => {
      const list = lists.get(part.list);
      return list ? <RelatedListCard definition={list} context={relatedContext} /> : null;
    },
    block: (part) => pieces[part.block],
    button: (part) => {
      const action = page?.actions.get(part.action);
      return action ? <CanvasButton part={part} action={action} /> : null;
    },
    image: (part) => (
      <CanvasPortrait
        name={
          part.image === "owner"
            ? (ownerNames[String(record.fields.Owner)] ?? "")
            : (page?.header.title ?? "")
        }
        size={part.size}
        round={part.round}
      />
    ),
  };
  return (
    <CanvasSheet
      store={store}
      parts={parts}
      language={language}
      state={state}
      shown={shownByRule(definition, state)}
      className="rounded-lg"
      rootProps={{ "data-canvas-page": true }}
    />
  );
}

function Title({ header: { title, subtitle } }: { header: RecordHeaderProps }) {
  return (
    <h2 className="canvas-title">
      {title}
      {subtitle ? <span className="text-md font-normal opacity-80"> · {subtitle}</span> : null}
    </h2>
  );
}
