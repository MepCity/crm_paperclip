"use client";

import { prune } from "@crm/core/canvas/access";
import type { CanvasDefinition, CanvasView } from "@crm/core/canvas/model";
import { DEFAULT_PRINT, printGeometry } from "@crm/core/canvas/print";
import { canvasState, shownByRule } from "@crm/core/canvas/rules";
import type { ModuleMetadata, RecordData } from "@crm/core/records";
import { useQueries } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { AllDayProvider } from "@/components/records/detail/all-day-context";
import { useCustomRelatedLists } from "@/components/records/detail/custom-related-lists";
import { FieldValueView } from "@/components/records/detail/field-value";
import { RelatedListCard } from "@/components/records/detail/related-list-card";
import { useRelatedListLayout } from "@/components/records/detail/related-list-layout";
import { RuleScores } from "@/components/records/detail/rule-scores";
import { RecordTimelineHistory } from "@/components/records/detail/timeline/record-timeline-history";
import { useUsedLists } from "@/components/records/detail/use-used-lists";
import { RecordFilesProvider } from "@/components/records/files/record-files-context";
import { usePrintReadiness } from "@/components/records/print/print-readiness";
import { PrintToolbar } from "@/components/records/print/print-toolbar";
import { SubformTable } from "@/components/records/subform/subform-table";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { useUserNames } from "@/lib/api/client/hooks";
import { useClientRecordService } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { moduleRecordPath, moduleTab } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { useCurrentUserId } from "@/lib/preferences";
import { PrintContent, PrintLoads } from "@/lib/records/print-content";
import { recordFormat } from "@/lib/records/record-format";
import { recordLayoutState } from "@/lib/records/record-rules";
import { moduleEntry } from "@/modules/directory";
import { useFeedsAccess } from "@/modules/feeds/feeds-access";
import { hasRecordFeed, RecordFeedTab } from "@/modules/feeds/use-record-feed";
import { linkedFieldList } from "@/modules/linked-records-list";
import { standardLists } from "@/modules/standard-lists";
import type { ModuleScreenDefinition } from "@/modules/types";
import { listModule } from "../list-modules";
import { CanvasField, CanvasPortrait } from "../render/pieces";
import { fixedStore } from "../render/store";
import { CanvasSheet } from "../render/view";
import "./designed-print.css";

export function PrintSheets({
  definition,
  records,
  render,
}: {
  definition: CanvasDefinition;
  records: readonly RecordData[];
  render: (record: RecordData) => ReactNode;
}) {
  const settings = definition.page.print ?? DEFAULT_PRINT;
  const geometry = printGeometry(settings);
  const perSheet =
    settings.mode === "grid" ? geometry.columns * geometry.rows : records.length || 1;
  const sheets = Array.from({ length: Math.ceil(records.length / perSheet) }, (_, index) =>
    records.slice(index * perSheet, (index + 1) * perSheet),
  );
  return (
    <div
      className="canvas-print"
      data-mode={settings.mode}
      data-center={settings.center || undefined}
      data-cut={(settings.mode !== "page" && settings.cuttingLines) || undefined}
      style={{ width: `${geometry.width}mm` }}
    >
      <style media="print">{geometry.pageRule}</style>
      {sheets.map((sheet) => (
        <div
          key={sheet[0]?.id}
          className="canvas-print-group"
          style={
            settings.mode === "grid"
              ? {
                  gridTemplateColumns: settings.autoWidth
                    ? `repeat(${geometry.columns}, minmax(0, 1fr))`
                    : `repeat(${geometry.columns}, ${geometry.itemWidth}mm)`,
                }
              : undefined
          }
        >
          {sheet.map((record) => (
            <article
              key={record.id}
              className="canvas-print-item"
              style={{
                minHeight: geometry.itemHeight ? `${geometry.itemHeight}mm` : undefined,
              }}
            >
              {render(record)}
            </article>
          ))}
        </div>
      ))}
    </div>
  );
}

interface PrintProps {
  orgSlug: string;
  module: ModuleMetadata;
  definition: ModuleScreenDefinition;
  design: CanvasView;
  title: string;
  moduleLabel: string;
  chooser: ReactNode;
}

export function DesignedListPrint({ ids, ...props }: PrintProps & { ids: readonly string[] }) {
  const service = useClientRecordService();
  const module = props.definition.apiName;
  const results = useQueries({
    queries: ids.slice(0, 100).map((id) => ({
      queryKey: apiKeys.record(props.orgSlug, module, id),
      queryFn: () => service.get(module, id),
      retry: false,
    })),
  });
  return (
    <DesignedPrint
      {...props}
      records={results.flatMap(({ data, isError }) => (data && !isError ? [data] : []))}
      loading={results.some(({ isPending }) => isPending)}
    />
  );
}

export function DesignedPrint({
  orgSlug,
  module,
  definition,
  design,
  records,
  title,
  moduleLabel,
  chooser,
  loading,
  onClose,
}: PrintProps & { records: readonly RecordData[]; loading?: boolean; onClose?: () => void }) {
  const readiness = usePrintReadiness();
  const sheets = (
    <PrintContent.Provider value>
      <PrintLoads.Provider value={readiness.report}>
        <PrintSheets
          definition={design.definition}
          records={records}
          render={(record) => (
            <PrintedRecord
              orgSlug={orgSlug}
              module={module}
              screen={definition}
              record={record}
              definition={design.definition}
            />
          )}
        />
      </PrintLoads.Provider>
    </PrintContent.Provider>
  );
  return (
    <div
      className={onClose ? "print-page print-page--preview" : "print-page"}
      data-print-kind="canvas"
    >
      <PrintToolbar
        title={title}
        moduleLabel={moduleLabel}
        {...readiness.toolbar}
        disabled={loading || readiness.toolbar.disabled}
        onClose={onClose}
        preview={Boolean(onClose)}
      >
        {chooser}
      </PrintToolbar>
      {onClose ? <div className="print-preview__ground">{sheets}</div> : sheets}
    </div>
  );
}

function PrintedRecord({
  orgSlug,
  module,
  screen,
  record,
  definition,
}: {
  orgSlug: string;
  module: ModuleMetadata;
  screen: ModuleScreenDefinition;
  record: RecordData;
  definition: CanvasDefinition;
}) {
  const tAdapter = useMetadataDisplayAdapter();
  const language = useUiLanguage();
  const t = useUiTranslations();
  const feeds = useFeedsAccess();
  const userId = useCurrentUserId() ?? "";
  const ownerNames = useUserNames();
  const format = recordFormat(useFormat(), record.fields);
  const permissions = usePermissions();
  const [layout] = useRelatedListLayout(module.apiName);
  const requested = useMemo(
    () =>
      new Set(
        Object.values(definition.nodes).flatMap((part) =>
          part.type === "related" ? [part.list] : [],
        ),
      ),
    [definition],
  );
  const custom = useCustomRelatedLists(orgSlug, screen, record);
  const lists = useMemo(
    () =>
      [
        ...standardLists(module.apiName),
        ...custom,
        ...(module.linkedLists ?? []).map((list, index) =>
          linkedFieldList(
            module.apiName,
            list,
            index,
            moduleEntry(list.module)?.list.linkField ?? "id",
            module.linkedListDefaultColumns,
          ),
        ),
      ].filter((list) => requested.has(list.id) && !layout.hidden.includes(list.id)),
    [module, requested, custom, layout.hidden],
  );
  const used = useUsedLists(
    module.apiName,
    record.id,
    lists.flatMap((list) => (list.onlyWhenUsed ? [list.id] : [])),
  );
  const closed: readonly string[] = permissions?.teamModules?.[module.apiName]?.closedLists ?? [];
  const readableLists = new Map(
    lists
      .filter((list) => {
        const related = list.linkedModule ?? listModule(list.id);
        return (
          (!related || moduleAllows(permissions, related, "view")) &&
          !closed.includes(list.id) &&
          (!list.onlyWhenUsed || used.has(list.id))
        );
      })
      .map((list) => [list.id, list]),
  );
  const { hidden } = recordLayoutState(module, record.fields, {
    userId,
    timeZone: format.timeZone,
    fiscalYear: format.fiscalYear,
  });
  const shownRecord = {
    ...record,
    fields: Object.fromEntries(Object.entries(record.fields).filter(([name]) => !hidden.has(name))),
  };
  const fields = new Map(
    module.fields
      .filter((field) => field.views.view && !hidden.has(field.apiName))
      .map((field) => [field.apiName, field]),
  );
  const sections = screen.detail.sections(module, shownRecord);
  const heading = screen.detail.header(shownRecord, { orgSlug }).title;
  const store = fixedStore({
    ...definition,
    ...prune(definition, (part) => {
      if (part.type === "field" && !fields.has(part.field)) return null;
      if (part.type === "related" && !readableLists.has(part.list)) return null;
      return part;
    }),
  });
  const state = canvasState(
    definition,
    shownRecord,
    { userId, now: new Date(), timeZone: format.timeZone },
    fields,
  );
  const renderValue = (name: string) => {
    const field = fields.get(name);
    if (!field) return null;
    const props = { field, value: shownRecord.fields[name] ?? null, format, ownerNames, orgSlug };
    return field.subform ? (
      <SubformTable {...props} title={tAdapter.getFieldLabel(module.apiName, field)} />
    ) : (
      <FieldValueView {...props} />
    );
  };
  return (
    <RecordFilesProvider module={module.apiName} recordId={record.id}>
      <AllDayProvider value={record.fields.All_day === true}>
        <CanvasSheet
          store={store}
          state={state}
          shown={shownByRule(definition, state)}
          language={language}
          staticContent
          style={{ maxWidth: "none", containerType: "normal" }}
          parts={{
            field: (part) => {
              const field = fields.get(part.field);
              if (!field) return null;
              if (field.subform)
                return <div className="canvas-print-subform">{renderValue(part.field)}</div>;
              return (
                <CanvasField
                  part={part}
                  label={tAdapter.getFieldLabel(module.apiName, field)}
                  language={language}
                  empty={shownRecord.fields[part.field] == null}
                >
                  {renderValue(part.field)}
                </CanvasField>
              );
            },
            related: ({ list }) => {
              const item = readableLists.get(list);
              return item ? (
                <RelatedListCard
                  definition={item}
                  context={{
                    orgSlug,
                    record,
                    parentMetadata: module,
                    module: module.apiName,
                    recordPath: (target, id) => moduleRecordPath(orgSlug, moduleTab(target), id),
                  }}
                />
              ) : null;
            },
            image: ({ image, size, round }) => (
              <CanvasPortrait
                name={
                  image === "owner" ? (ownerNames[String(shownRecord.fields.Owner)] ?? "") : heading
                }
                size={size}
                round={round}
              />
            ),
            button: () => null,
            block: ({ block }) => {
              switch (block) {
                case "title":
                  return <h2>{heading}</h2>;
                case "card":
                  return (
                    <dl>
                      {module.businessCardFields
                        .filter((name) => fields.has(name))
                        .map((name) => (
                          <div key={name}>
                            <dt>{fields.get(name)?.label}</dt>
                            <dd>{renderValue(name)}</dd>
                          </div>
                        ))}
                    </dl>
                  );
                case "status":
                  return renderValue(screen.detail.statusRibbon?.field ?? "");
                case "tags":
                  return renderValue("Tag");
                case "scores":
                  return <RuleScores module={module.apiName} record={shownRecord} />;
                case "feeds":
                  return feeds.view && hasRecordFeed(module.apiName) ? (
                    <RecordFeedTab orgSlug={orgSlug} module={module.apiName} recordId={record.id} />
                  ) : null;
                case "timeline":
                  return !permissions || permissions.tools.recordTimeline ? (
                    <RecordTimelineHistory
                      module={module.apiName}
                      recordId={record.id}
                      format={format}
                      heading={t("records.chrome.timelineHistory")}
                      filterButtonLabel={t("recordUi.timeline.historyFilter")}
                      modulesLabel={t("recordUi.search.modules")}
                      modulesAllLabel={t("records.chrome.allModules")}
                      moduleOptions={[]}
                      usersLabel={t("recordUi.timeline.users")}
                      usersAllLabel={t("recordUi.timeline.allUsers")}
                      userOptions={[]}
                      timeLabel={t("records.reminder.time")}
                      sourcesLabel={t("recordUi.timeline.sources")}
                      sourcesAllLabel={t("recordUi.timeline.allSources")}
                      sourceOptions={[]}
                      applyLabel={t("records.filter.apply")}
                      onApply={() => {}}
                      initialFilterExpanded={false}
                    />
                  ) : null;
                case "lines":
                  return sections.map(({ title, node }) =>
                    node ? (
                      <section key={title}>
                        <h3>{title}</h3>
                        {node}
                      </section>
                    ) : null,
                  );
              }
            },
          }}
        />
      </AllDayProvider>
    </RecordFilesProvider>
  );
}
