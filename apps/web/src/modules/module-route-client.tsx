"use client";

import type { WorkCalendar } from "@crm/core";
import type { FieldValue } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { DedupConflictRoute } from "@/components/records/deduplicate/dedup-conflict-route";
import { RecordDetailScreen } from "@/components/records/detail/record-detail-screen";
import { DraftsPage } from "@/components/records/drafts/drafts-page";
import { MergeDuplicatesScreen } from "@/components/records/merge/merge-duplicates-screen";
import { ListPrintScreen } from "@/components/records/print/list-print-screen";
import { RecordPrintScreen } from "@/components/records/print/record-print-screen";
import { SubmissionsPage } from "@/components/records/submissions/submissions-page";
import { ManageTagsClient } from "@/components/records/tags/manage-tags-client";
import { AccessDenied } from "@/components/shell/access-denied";
import { usePermissions } from "@/lib/access";
import {
  moduleListDefaultPath,
  moduleRecordClonePath,
  moduleRecordEditPath,
  moduleRecordMergePath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { ConvertedLeadGate } from "./leads/converted-lead-gate";
import { LeadConvertScreen } from "./leads/lead-convert-screen";
import { ModuleFormClient } from "./module-form-client";
import { ModuleListClient } from "./module-list-client";
import { resolveModuleScreen } from "./registry";

export type ModuleRouteKind =
  | "list"
  | "detail"
  | "create"
  | "edit"
  | "clone"
  | "merge"
  | "convert"
  | "deduplicate"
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
  detail: "view",
  create: "create",
  clone: "create",
  edit: "edit",
  convert: "convert",
  merge: "merge",
  deduplicate: "merge",
  tags: "view",
  drafts: "create",
  submissions: "view",
  print: "print",
  "print-list": "print",
};

interface ModuleRouteProps {
  moduleTab: string;
  kind: ModuleRouteKind;
  orgSlug: string;
  viewId?: string;
  recordId?: string;
  currentUserId: string;
  orgName?: string;
  createPrefill?: Readonly<Record<string, FieldValue>>;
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
  orgName = "",
  createPrefill,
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
      (kind === "tags" && !permissions.tools.tags))
  )
    return <AccessDenied />;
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
    return <DraftsPage onBack={() => router.push(listHref)} />;
  }
  if (kind === "submissions")
    return (
      <SubmissionsPage
        module={definition.apiName}
        pluralLabel={definition.pluralLabel}
        listHref={moduleListDefaultPath(orgSlug, definition.tab)}
      />
    );
  if (kind === "list")
    return (
      <ModuleListClient
        definition={definition}
        orgSlug={orgSlug}
        viewId={viewId}
        currentUserId={currentUserId}
        workCalendar={workCalendar}
      />
    );
  if (kind === "print-list")
    return <ListPrintScreen orgSlug={orgSlug} viewId={viewId} definition={definition} />;
  if (kind === "print" && recordId)
    return (
      <RecordPrintScreen
        orgSlug={orgSlug}
        orgName={orgName}
        recordId={recordId}
        definition={definition}
      />
    );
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
  if (kind === "detail" && recordId) {
    const paths = {
      defaultList: moduleListDefaultPath,
      record: moduleRecordPath,
      edit: moduleRecordEditPath,
      clone: moduleRecordClonePath,
      merge: moduleRecordMergePath,
    };
    const DetailScreen = definition.detail.Screen;
    if (DetailScreen) {
      return (
        <DetailScreen orgSlug={orgSlug} recordId={recordId} paths={paths} definition={definition} />
      );
    }
    return (
      <RecordDetailScreen
        definition={definition}
        orgSlug={orgSlug}
        recordId={recordId}
        paths={paths}
      />
    );
  }
  return (
    <ModuleFormClient
      definition={definition}
      orgSlug={orgSlug}
      currentUserId={currentUserId}
      createPrefill={createPrefill}
      recordId={kind === "edit" ? recordId : undefined}
      cloneSourceId={kind === "clone" ? recordId : undefined}
    />
  );
}
