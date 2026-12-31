"use client";

import type { ModuleApiName, RecordData } from "@crm/core/records";
import { APPOINTMENT_PARENTS, APPOINTMENTS } from "@crm/core/records/booking";
import { useRouter } from "next/navigation";
import { type ComponentProps, useState } from "react";
import { lateWindow } from "@/components/shell/late-window";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import {
  laterModuleProps,
  resolveLaterModule,
  useLaterModuleReason,
} from "@/components/ui/later-module";
import { Link } from "@/components/ui/link";
import { SplitButton } from "@/components/ui/split-button";
import type { MessageKey } from "@/i18n/catalogs";
import { english } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";
import {
  configuresModule,
  type RecordAccess,
  recordAllows,
  useModulePermission,
  usePermissions,
} from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { moduleCreatePath, moduleTab } from "@/lib/crm-paths";
import { useCurrentUserId } from "@/lib/preferences";
import { PrintTableTitle, usePrintContent } from "@/lib/records/print-content";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import {
  ACTIVITY_ADD_NEW_ENTRIES,
  type ActivityModule,
  APPOINTMENT_ENTRY,
  activityPrefillFields,
  openActivityCreate,
} from "@/modules/activity-add-new";
import { ButtonRow, usePlacedButtons } from "@/modules/custom-actions/placed-buttons";
import { moduleEntry } from "@/modules/directory";
import { LIST_LINKS } from "@/modules/related-list-catalogue";
import type {
  RelatedListBodyContext,
  RelatedListControlDefinition,
  RelatedListDefinition,
} from "@/modules/types";
import { ActivityCardControls } from "./activity-card-view";
import { createsActivities } from "./record-call-context";
import { RelatedListIdProvider } from "./related-counts";
import { RelatedListColumnContext } from "./related-list-columns";

// Loaded on use: the window reads the module registry, whose definitions hold these cards.
const AssignRecordsDialog = lateWindow<
  ComponentProps<typeof import("./assign-records-dialog").AssignRecordsDialog>
>(
  async () => (await import("./assign-records-dialog")).AssignRecordsDialog,
  ({ onClose }) => onClose(),
);

const MeetingInformationDialog = lateWindow<
  ComponentProps<
    typeof import("@/modules/meetings/meeting-information-dialog").MeetingInformationDialog
  >
>(
  async () =>
    (await import("@/modules/meetings/meeting-information-dialog")).MeetingInformationDialog,
  ({ onClose }) => onClose(),
);

export interface RelatedListCardProps {
  definition: RelatedListDefinition;
  context?: RelatedListBodyContext;
}

function ActivityAddNew({
  label,
  orgSlug,
  module,
  record,
  returnTo,
}: {
  label: string;
  orgSlug: string;
  module: ModuleApiName;
  record: RecordData;
  returnTo: string;
}) {
  const router = useRouter();
  const adapter = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const currentUserId = useCurrentUserId() ?? "";
  const [meetingOpen, setMeetingOpen] = useState(false);
  const mayBook = useModulePermission(APPOINTMENTS, "create");
  const entries = (
    mayBook && (APPOINTMENT_PARENTS as readonly string[]).includes(module)
      ? [...ACTIVITY_ADD_NEW_ENTRIES, APPOINTMENT_ENTRY]
      : ACTIVITY_ADD_NEW_ENTRIES
  ).filter((entry) =>
    moduleAllows(
      permissions,
      entry.module === "Meetings"
        ? "Events"
        : entry.module === "Appointments"
          ? APPOINTMENTS
          : entry.module,
      "create",
    ),
  );
  if (!entries.length) return null;
  function open(activity: ActivityModule) {
    if (activity === "Meetings") {
      setMeetingOpen(true);
      return;
    }
    openActivityCreate(orgSlug, activity, module, record, (path) => router.push(path), returnTo);
  }
  return (
    <>
      <SplitButton
        label={label}
        onPress={() => {
          const first = entries[0];
          if (first) open(first.module);
        }}
        items={entries.map((entry) => ({
          id: `add-new-${entry.module}`,
          label: adapter.getModuleSingular(
            entry.module === APPOINTMENT_ENTRY.module ? APPOINTMENTS : entry.module,
            entry.label,
          ),
          onAction: () => open(entry.module),
        }))}
      />
      {meetingOpen ? (
        <MeetingInformationDialog
          orgSlug={orgSlug}
          currentUserId={currentUserId}
          initialValues={activityPrefillFields(module, record)}
          onClose={() => setMeetingOpen(false)}
          onCreated={() => setMeetingOpen(false)}
        />
      ) : null}
    </>
  );
}

/** Card control words the module definitions pass as English labels. */
const CONTROL_LABELS: Readonly<Record<string, MessageKey>> = {
  Customize: "recordUi.relatedList.customize",
  Expand: "recordUi.relatedList.expand",
  Attach: "records.attachments.attach",
  Add: "records.links.addConfirm",
  "Add Link": "metadata.relatedLists.addLink",
  "Add Contact": "recordUi.relatedList.addContact",
  "Add Contact Role": "recordUi.relatedList.addContactRole",
  Assign: "records.chrome.assign",
  Tasks: "metadata.modules.Tasks.plural",
  Meetings: "metadata.modules.Meetings.plural",
  Calls: "metadata.modules.Calls.plural",
};

/** The cards whose view and fields a person can choose. */
const ACTIVITY_CARDS = { "open-activities": "open", "closed-activities": "closed" } as const;
const ACTIVITY_CONTROL = /^(column-view|table-plus|expand)-/;

export function RelatedListCard(props: RelatedListCardProps) {
  return (
    <RelatedListIdProvider value={props.definition.columnKey ?? props.definition.id}>
      <CardOfList {...props} />
    </RelatedListIdProvider>
  );
}

function CardOfList({ definition, context }: RelatedListCardProps) {
  const printing = usePrintContent();
  const baseLabel = useRecordLabel();
  const t = useUiTranslations();
  const permissions = usePermissions();
  const adapter = useMetadataDisplayAdapter();
  const placed = usePlacedButtons();
  const [assigning, setAssigning] = useState(false);
  const [columnAnchor, setColumnAnchor] = useState<HTMLDivElement | null>(null);
  const laterReason = useLaterModuleReason();
  const recordLabel = (label: string) => {
    const key = Object.hasOwn(CONTROL_LABELS, label) ? CONTROL_LABELS[label] : undefined;
    return key ? t(key) : baseLabel(label);
  };
  const {
    id,
    title,
    moduleKey,
    targetId,
    upperControls: ownControls = [],
    emptyStateText,
    loadingText,
    activityColumns,
    subtabs,
    subtabRowEndControl,
    tableColumns,
    tablePreviewRows,
    showEmptyTable,
    socialLinks,
    socialGuidance,
    introductoryText,
    bodyAction,
  } = definition;

  const [activeSubtab, setActiveSubtab] = useState(subtabs?.[0]?.id ?? "");
  const displayTitle = definition.typedTitle ? title : adapter.getRelatedListTitle(id, title);
  const metadata = context?.parentMetadata;
  const columnScope =
    metadata && context?.record
      ? {
          orgSlug: context.orgSlug,
          metadata,
          listId: definition.columnKey ?? id,
          anchor: columnAnchor,
          canSave:
            !printing &&
            Boolean(metadata.revision) &&
            configuresModule(permissions, metadata.apiName),
        }
      : null;
  const customCard = definition.renderCard?.({
    orgSlug: "",
    recordPath: () => "#",
    ...context,
    definition: displayTitle === title ? definition : { ...definition, title: displayTitle },
  });
  const customBody = definition.renderBody?.({
    orgSlug: "",
    recordPath: () => "#",
    ...context,
    definition,
  });

  // Hidden, not disabled: add buttons need edit on the parent (profile ∧ `$access`).
  const parentFlags =
    permissions && context?.module ? permissions.modules[context.module] : undefined;
  const parentAccess = (context?.record as { $access?: RecordAccess } | undefined)?.$access;
  const canAdd = (parentFlags?.edit ?? true) && recordAllows(parentAccess, "edit");
  const activities =
    definition.renderBody && context?.record && context.module
      ? ACTIVITY_CARDS[id as keyof typeof ACTIVITY_CARDS]
      : undefined;
  const [linkedModule, linkField] = LIST_LINKS[context?.module ?? ""]?.[id] ?? [];
  const parent =
    linkedModule && context?.record && context.module && context.navigate
      ? {
          module: context.module,
          id: context.record.id,
          name: String(
            context.record.fields[moduleEntry(context.module)?.list.linkField ?? ""] ?? "",
          ),
        }
      : null;
  const linkedFlags = linkedModule ? permissions?.modules[linkedModule] : undefined;
  const upperControls = parent
    ? (ownControls.length
        ? ownControls
        : [
            { id: `assign-${id}`, label: english.records.chrome.assign, type: "button" as const },
            { id: `new-${id}`, label: english.records.chrome.new, type: "button" as const },
          ]
      ).flatMap((control): RelatedListControlDefinition[] => {
        if (control.id.startsWith("assign-")) {
          if (linkedFlags?.edit === false) return [];
          return [control.onAction ? control : { ...control, onAction: () => setAssigning(true) }];
        }
        if (control.id.startsWith("new-")) {
          if (linkedFlags?.create === false) return [];
          return [control.onAction ? control : { ...control, onAction: createLinked }];
        }
        return [control];
      })
    : ownControls;

  function createLinked() {
    if (!parent || !linkedModule || !linkField || !context) return;
    writeRecordCreatePrefill(context.orgSlug, {
      module: linkedModule,
      fields: { [linkField]: parent },
    });
    context.navigate?.(moduleCreatePath(context.orgSlug, moduleTab(linkedModule)));
  }
  const visibleControls = upperControls.filter(
    (c) => (canAdd || !c.id.startsWith("add")) && !(activities && ACTIVITY_CONTROL.test(c.id)),
  );
  const afterTitleControls = visibleControls.filter((c) => c.position === "after-title");
  const rightControls = visibleControls.filter((c) => c.position !== "after-title");

  function renderControl(ctrl: RelatedListControlDefinition) {
    const laterMod = resolveLaterModule(ctrl.moduleKey);
    const moreLaterMod =
      ctrl.moreModuleKey !== undefined ? resolveLaterModule(ctrl.moreModuleKey) : laterMod;
    if (
      ctrl.type === "split-button" &&
      ctrl.id === "add-new" &&
      id === "open-activities" &&
      context?.record &&
      context.module &&
      createsActivities(context.module)
    ) {
      return (
        <ActivityAddNew
          key={ctrl.id}
          label={recordLabel(ctrl.label)}
          orgSlug={context.orgSlug}
          module={context.module}
          record={context.record}
          returnTo={context.recordPath(context.module, context.record.id)}
        />
      );
    }
    if (ctrl.type === "split-button") {
      return (
        <SplitButton
          key={ctrl.id}
          label={recordLabel(ctrl.label)}
          laterModule={laterMod}
          moreLaterModule={moreLaterMod}
          items={
            ctrl.options
              ? ctrl.options.map((opt) => ({
                  id: opt.id,
                  label: recordLabel(opt.label),
                  laterModule: laterMod,
                  onAction: opt.onAction ?? (() => {}),
                }))
              : [
                  {
                    id: `${ctrl.id}-more`,
                    label: ctrl.label,
                    laterModule: moreLaterMod,
                    onAction: () => {},
                  },
                ]
          }
        />
      );
    }
    if (ctrl.type === "select") {
      return (
        <Button
          key={ctrl.id}
          variant="recordSelector"
          size="cardSelector"
          laterModule={laterMod}
          onPress={ctrl.onAction}
        >
          <span>{recordLabel(ctrl.label)}</span>
          <Icons.chevronDown aria-hidden className="size-3 text-(--color-form-caret)" />
        </Button>
      );
    }
    if (ctrl.type === "icon-button") {
      const IconComponent =
        ctrl.icon ??
        (ctrl.label.toLowerCase().includes("expand") || ctrl.id.toLowerCase().includes("expand")
          ? Icons.diagonalExpand
          : Icons.tablePlus);
      return (
        <Button
          key={ctrl.id}
          variant="icon"
          size="compact"
          aria-label={recordLabel(ctrl.label)}
          laterModule={laterMod}
          onPress={ctrl.onAction}
        >
          <IconComponent aria-hidden className="size-4" />
        </Button>
      );
    }
    return (
      <Button
        key={ctrl.id}
        variant="relatedAction"
        size="relatedAction"
        laterModule={laterMod}
        onPress={ctrl.onAction}
      >
        <span data-related-action-label>{recordLabel(ctrl.label)}</span>
      </Button>
    );
  }

  const recordId = context?.record?.id;
  const ownButtons = recordId && !printing ? placed.at("related", id) : [];
  const customButtons = ownButtons.length ? (
    <ButtonRow
      buttons={ownButtons}
      variant="relatedAction"
      size="relatedAction"
      onPress={(button) => recordId && placed.press(button, { recordIds: [recordId] })}
    />
  ) : null;

  if (customCard != null)
    return (
      <RelatedListColumnContext.Provider value={columnScope}>
        {customButtons && !printing ? (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">{customButtons}</div>
            {customCard}
          </div>
        ) : (
          customCard
        )}
      </RelatedListColumnContext.Provider>
    );

  return (
    <section
      id={targetId}
      aria-label={displayTitle}
      data-related-card={id}
      className="detail-card border border-panel-border"
    >
      <div className="flex items-center justify-between min-h-(--size-list-header-height) py-2 border-b border-panel-border">
        <div className="flex items-center gap-3">
          <h3 className="text-md font-bold text-text-strong">{displayTitle}</h3>
          {printing ? null : afterTitleControls.map((ctrl) => renderControl(ctrl))}
          {/* Beside the title: some lists draw their own controls into the right corner. */}
          {customButtons}
        </div>
        {!printing && (rightControls.length > 0 || activities || columnScope?.canSave) && (
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            {rightControls.map((ctrl) => renderControl(ctrl))}
            {columnScope?.canSave ? (
              <div
                ref={setColumnAnchor}
                className="size-(--size-list-view-icon) shrink-0 empty:hidden"
              />
            ) : null}
            {activities && context?.record && context.module ? (
              <ActivityCardControls
                variant={activities}
                title={displayTitle}
                parentModule={context.module}
                parentRecord={context.record}
                recordPath={context.recordPath}
              />
            ) : null}
          </div>
        )}
      </div>

      {customBody != null ? (
        <PrintTableTitle.Provider value={printing ? displayTitle : undefined}>
          <RelatedListColumnContext.Provider value={columnScope}>
            {customBody}
          </RelatedListColumnContext.Provider>
        </PrintTableTitle.Provider>
      ) : tableColumns &&
        tableColumns.length > 0 &&
        tablePreviewRows &&
        tablePreviewRows.length > 0 ? (
        <div className="overflow-x-auto py-2">
          <table className="w-full text-left text-md">
            <thead>
              {printing ? (
                <tr className="canvas-print-table-title">
                  <th colSpan={tableColumns.length + 1}>{displayTitle}</th>
                </tr>
              ) : null}
              <tr className="border-b border-panel-border text-text-muted">
                <th scope="col" className="w-8 px-2 py-2">
                  <span className="sr-only">{t("recordUi.relatedList.selection")}</span>
                </th>
                {tableColumns.map((col) => (
                  <th key={col.id} className="px-2 py-2 font-semibold text-text-strong">
                    {adapter.getNamedLabel(col.label)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tablePreviewRows.map((row) => (
                <tr key={row.id} className="border-b border-panel-border last:border-b-0">
                  <td className="px-2 py-2" />
                  {tableColumns.map((col) => {
                    const cellValue = row.cells[col.id] ?? "";
                    if (col.cellKind === "recordLink" && row.recordLink) {
                      return (
                        <td key={col.id} className="px-2 py-2">
                          <Link
                            href={row.recordLink.href}
                            variant="body"
                            className="text-primary hover:underline font-normal"
                          >
                            {cellValue}
                          </Link>
                        </td>
                      );
                    }
                    if (col.cellKind === "emailLink" && row.emailLink) {
                      return (
                        <td key={col.id} className="px-2 py-2">
                          <Link
                            href={row.emailLink.href}
                            variant="body"
                            laterModule="M10"
                            className="text-primary hover:underline font-normal"
                          >
                            {cellValue}
                          </Link>
                        </td>
                      );
                    }
                    if (col.cellKind === "phoneAction" && row.phoneAction) {
                      return (
                        <td key={col.id} className="px-2 py-2">
                          <span className="inline-flex items-center gap-2">
                            <span>{cellValue}</span>
                            <Button
                              variant="icon"
                              size="compact"
                              aria-label={t("recordUi.common.call")}
                              laterModule={row.phoneAction.moduleKey ?? "M5"}
                              className="size-6 text-text-muted"
                            >
                              <Icons.phone aria-hidden className="size-3.5" />
                            </Button>
                          </span>
                        </td>
                      );
                    }
                    return (
                      <td key={col.id} className="px-2 py-2 text-text">
                        {cellValue}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : loadingText ? (
        <div data-part="empty" className="py-8 text-center text-md text-text-empty">
          {loadingText}
        </div>
      ) : activityColumns && activityColumns.length > 0 ? (
        <div className="flex divide-x divide-panel-border overflow-x-auto py-2">
          {activityColumns.map((col) => {
            const ColumnIcon = col.icon;
            return (
              <div key={col.id} className="flex-1 min-w-[220px] px-4 py-2">
                <div className="flex items-center gap-2 mb-3">
                  {ColumnIcon && (
                    <ColumnIcon aria-hidden className="size-3.5 text-text-muted shrink-0" />
                  )}
                  <span className="text-md font-semibold text-text-strong">
                    {recordLabel(col.title)}
                  </span>
                  <span className="inline-flex items-center justify-center min-w-5 h-4 px-1 rounded-full bg-surface-active text-2xs font-semibold text-text-muted">
                    {col.count}
                  </span>
                </div>
                <div data-part="empty" className="py-4 text-center text-md text-text-empty">
                  {recordLabel(col.emptyText)}
                </div>
              </div>
            );
          })}
        </div>
      ) : subtabs && subtabs.length > 0 ? (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 border-b border-panel-border pt-2">
            <div role="tablist" className="flex gap-4">
              {subtabs.map((tab) => {
                const tabLater = resolveLaterModule(moduleKey);
                const isSelected = activeSubtab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => !tabLater && setActiveSubtab(tab.id)}
                    {...(tabLater ? laterModuleProps(tabLater, laterReason) : {})}
                    className={`pb-2 text-md transition-colors ${
                      isSelected
                        ? "border-b-2 border-primary text-primary font-semibold"
                        : "text-text-muted hover:text-text font-normal"
                    }`}
                  >
                    {recordLabel(tab.label)}
                  </button>
                );
              })}
            </div>
            {subtabRowEndControl ? (
              <div className="pb-2 shrink-0">{renderControl(subtabRowEndControl)}</div>
            ) : null}
          </div>
          <div data-part="empty" className="py-8 text-center text-md text-text-empty">
            {emptyStateText ? recordLabel(emptyStateText) : emptyStateText}
          </div>
        </div>
      ) : socialLinks && socialLinks.length > 0 ? (
        <div className="flex divide-x divide-panel-border py-4">
          <div className="flex flex-col gap-2.5 pr-8 min-w-[200px]">
            {socialLinks.map((link) => (
              <Link
                key={link.id}
                href={`#${link.id}`}
                variant="body"
                laterModule={resolveLaterModule(link.moduleKey)}
                className="text-primary hover:underline font-normal text-md"
              >
                {link.label}
              </Link>
            ))}
          </div>
          {socialGuidance && (
            <div className="pl-8 flex items-center max-w-lg">
              <p className="text-sm text-text-muted leading-relaxed">{socialGuidance}</p>
            </div>
          )}
        </div>
      ) : introductoryText ? (
        <div className="py-5">
          <p className="text-md text-text-muted mb-4 max-w-2xl">{introductoryText}</p>
          {bodyAction && (
            <Button
              variant="secondary"
              size="compact"
              laterModule={resolveLaterModule(bodyAction.moduleKey)}
              onPress={bodyAction.onAction}
            >
              {bodyAction.label}
            </Button>
          )}
        </div>
      ) : showEmptyTable && tableColumns && tableColumns.length > 0 ? (
        <div className="overflow-x-auto py-2">
          <table className="w-full text-left text-md">
            <thead>
              {printing ? (
                <tr className="canvas-print-table-title">
                  <th colSpan={tableColumns.length + 1}>{displayTitle}</th>
                </tr>
              ) : null}
              <tr className="border-b border-panel-border text-text-muted">
                <th scope="col" className="w-8 px-2 py-2">
                  <span className="sr-only">{t("recordUi.relatedList.selection")}</span>
                </th>
                {tableColumns.map((col) => (
                  <th key={col.id} className="px-2 py-2 font-semibold text-text-strong">
                    {adapter.getNamedLabel(col.label)}
                  </th>
                ))}
              </tr>
            </thead>
          </table>
          <div data-part="empty" className="py-8 text-center text-md text-text-empty">
            {emptyStateText ? recordLabel(emptyStateText) : emptyStateText}
          </div>
        </div>
      ) : (
        <div data-part="empty" className="py-8 text-center text-md text-text-empty">
          {emptyStateText ? recordLabel(emptyStateText) : emptyStateText}
        </div>
      )}
      {assigning && parent && linkedModule && linkField ? (
        <AssignRecordsDialog
          module={linkedModule}
          field={linkField}
          parent={parent}
          onClose={() => setAssigning(false)}
        />
      ) : null}
    </section>
  );
}
