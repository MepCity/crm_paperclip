"use client";

import type { WorkCalendar } from "@crm/core";
import type { FieldValue } from "@crm/core/records";
import { useRouter, useSearchParams } from "next/navigation";
import type { ComponentProps } from "react";
import { DedupConflictRoute } from "@/components/records/deduplicate/dedup-conflict-route";
import { DraftsPage } from "@/components/records/drafts/drafts-page";
import type { MassTool } from "@/components/records/list/mass-tools";
import { MassToolsPage } from "@/components/records/mass/mass-tools-page";
import { MergeDuplicatesScreen } from "@/components/records/merge/merge-duplicates-screen";
import { ListPrintScreen } from "@/components/records/print/list-print-screen";
import { MailingLabelsScreen } from "@/components/records/print/mailing-labels-screen";
import { RecordPrintScreen } from "@/components/records/print/record-print-screen";
import { SplitViewPage } from "@/components/records/split/split-view-page";
import { SubmissionsPage } from "@/components/records/submissions/submissions-page";
import { ManageTagsClient } from "@/components/records/tags/manage-tags-client";
import { CustomViewPage, ManageViewsPage } from "@/components/records/views/custom-view-page";
import { AccessDenied } from "@/components/shell/access-denied";
import { usePermissions } from "@/lib/access";
import { moduleListDefaultPath, moduleRecordPath } from "@/lib/crm-paths";
import type { WizardDraftItem, WizardUse } from "@/server/wizards";
import { ConvertedLeadGate } from "./leads/converted-lead-gate";
import { LeadConvertScreen } from "./leads/lead-convert-screen";
import { ModuleFormClient } from "./module-form-client";
import { ModuleListClient } from "./module-list-client";
import { ModuleRecordDetail } from "./module-record-detail";
import { resolveModuleScreen } from "./registry";
import { WizardDrafts } from "./wizards/wizard-drafts";

export type ModuleRouteKind =
  | "list"
  | "begin"
  | "detail"
  | "create"
  | "edit"
  | "clone"
  | "merge"
  | "convert"
  | "deduplicate"
  | "view-create"
  | "view-edit"
  | "view-clone"
  | "views-manage"
  | "mass-tools"
  | "split-create"
  | "split-edit"
  | "tags"
  | "drafts"
  | "submissions"
  | "print"
  | "print-list";

const routePermission: Record<
  ModuleRouteKind,
  "view" | "create" | "edit" | "convert" | "merge" | "print"
> = {
  list: "view",
  begin: "view",
  detail: "view",
  create: "create",
  clone: "create",
  edit: "edit",
  convert: "convert",
  merge: "merge",
  deduplicate: "merge",
  "view-create": "view",
  "view-edit": "view",
  "view-clone": "view",
  "views-manage": "view",
  "mass-tools": "view",
  "split-create": "view",
  "split-edit": "view",
  tags: "view",
  drafts: "create",
  submissions: "view",
  print: "print",
  "print-list": "print",
};

/** Pages for whose use the profile needs the right to manage views. */
const makesViews: ReadonlySet<ModuleRouteKind> = new Set([
  "view-create",
  "view-clone",
  "split-create",
  "split-edit",
]);
const viewModes = { "view-create": "create", "view-edit": "edit", "view-clone": "clone" } as const;

interface ModuleRouteProps {
  moduleTab: string;
  kind: ModuleRouteKind;
  orgSlug: string;
  viewId?: string;
  recordId?: string;
  currentUserId: string;
  createPrefill?: Readonly<Record<string, FieldValue>>;
  wizards?: WizardUse;
  drafts?: readonly WizardDraftItem[];
  hasDrafts?: boolean;
  massTool?: MassTool;
  splitId?: string;
  /** Given to the list, whose timeline can leave the days off out. */
  workCalendar?: WorkCalendar;
}

export function ModuleRouteClient(props: ModuleRouteProps) {
  const leadId =
    ["detail", "edit", "clone"].includes(props.kind) &&
    resolveModuleScreen(props.moduleTab)?.apiName === "Leads"
      ? props.recordId
      : undefined;
  const screen = <ModuleRoute {...props} />;
  return leadId ? (
    <ConvertedLeadGate orgSlug={props.orgSlug} leadId={leadId}>
      {screen}
    </ConvertedLeadGate>
  ) : (
    screen
  );
}

function ModuleRoute({
  moduleTab,
  kind,
  orgSlug,
  viewId,
  recordId,
  currentUserId,
  createPrefill,
  wizards,
  drafts,
  hasDrafts,
  massTool,
  splitId,
  workCalendar,
}: ModuleRouteProps) {
  const definition = resolveModuleScreen(moduleTab);
  if (!definition) throw new Error("Unknown module screen.");
  const router = useRouter();
  const permissions = usePermissions();
  const moduleFlags = permissions?.modules[definition.apiName];
  if (
    permissions &&
    moduleFlags &&
    (!moduleFlags.view ||
      !moduleFlags[routePermission[kind]] ||
      (kind === "tags" && !permissions.tools.tags) ||
      (makesViews.has(kind) && !permissions.tools.manageViews))
  )
    return <AccessDenied />;
  const page = { orgSlug, module: definition.apiName, plural: definition.list.pluralLabel };
  if (kind === "view-create" || kind === "view-edit" || kind === "view-clone")
    return <CustomViewPage {...page} mode={viewModes[kind]} viewId={viewId} />;
  if (kind === "views-manage")
    return <ManageViewsPage {...page} mayManage={permissions?.tools.manageViews ?? true} />;
  if (kind === "split-create" || kind === "split-edit")
    return <SplitViewPage {...page} linkField={definition.list.linkField} splitId={splitId} />;
  if (kind === "mass-tools" && massTool)
    return (
      <MassToolsPage
        key={massTool}
        {...page}
        type={massTool}
        singular={definition.list.singularLabel}
        allView={definition.list.pinnedViews?.[0]}
        linkField={definition.list.linkField}
        linkFieldLabel={definition.list.linkFieldLabel}
      />
    );
  if (kind === "tags") {
    const listHref = moduleListDefaultPath(orgSlug, definition.tab);
    return (
      <ManageTagsClient
        key={`${orgSlug}:${definition.apiName}`}
        orgSlug={orgSlug}
        module={definition.apiName}
        moduleName={definition.pluralLabel}
        onBack={() => router.push(listHref)}
      />
    );
  }
  if (kind === "drafts") {
    const listHref = moduleListDefaultPath(orgSlug, definition.tab);
    return (
      <DraftsPage onBack={() => router.push(listHref)}>
        {drafts && (
          <WizardDrafts
            orgSlug={orgSlug}
            tab={definition.tab}
            module={definition.apiName}
            drafts={drafts}
          />
        )}
      </DraftsPage>
    );
  }
  if (kind === "submissions")
    return (
      <SubmissionsPage
        module={definition.apiName}
        pluralLabel={definition.pluralLabel}
        listHref={moduleListDefaultPath(orgSlug, definition.tab)}
      />
    );
  if (kind === "list" || kind === "begin")
    return (
      <ModuleListClient
        definition={definition}
        orgSlug={orgSlug}
        viewId={viewId}
        currentUserId={currentUserId}
        workCalendar={workCalendar}
        begin={kind === "begin"}
        hasDrafts={hasDrafts}
      />
    );
  if (kind === "print-list")
    return <PrintListRoute orgSlug={orgSlug} viewId={viewId} definition={definition} />;
  if (kind === "print" && recordId)
    return <RecordPrintScreen orgSlug={orgSlug} recordId={recordId} definition={definition} />;
  if (kind === "deduplicate")
    return <DedupConflictRoute orgSlug={orgSlug} definition={definition} />;
  if (kind === "convert" && recordId)
    return <LeadConvertScreen orgSlug={orgSlug} recordId={recordId} />;
  if (kind === "merge" && recordId) {
    const paths = {
      defaultList: moduleListDefaultPath,
      record: moduleRecordPath,
    };
    return (
      <MergeDuplicatesScreen
        orgSlug={orgSlug}
        recordId={recordId}
        definition={definition}
        paths={paths}
      />
    );
  }
  if (kind === "detail" && recordId)
    return <ModuleRecordDetail definition={definition} orgSlug={orgSlug} recordId={recordId} />;
  return (
    <ModuleFormClient
      definition={definition}
      orgSlug={orgSlug}
      currentUserId={currentUserId}
      createPrefill={createPrefill}
      wizards={wizards}
      recordId={kind === "edit" ? recordId : undefined}
      cloneSourceId={kind === "clone" ? recordId : undefined}
    />
  );
}

/** The table of a list, or the mailing labels of the records ticked in it. */
function PrintListRoute(props: ComponentProps<typeof ListPrintScreen>) {
  const labels = useSearchParams()?.get("labels") === "1";
  return labels ? <MailingLabelsScreen {...props} /> : <ListPrintScreen {...props} />;
}
