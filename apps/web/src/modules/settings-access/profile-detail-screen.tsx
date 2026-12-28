"use client";

import type { ProfileDetail, ProfileSummary } from "@crm/core/access";
import { OWNED_MODULES, type ProfilePermissions } from "@crm/core/access/catalogue";
import { type AppId, closesFeature, closesModule, closesRight } from "@crm/core/apps/model";
import { hasExecuteTools } from "@crm/core/mcp/catalogue";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectItem } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { accessName } from "@/i18n/access-names";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access";
import { useMadeModules, useOpenModules } from "@/lib/made-modules-context";
import { createAccessClient } from "./api";
import { profileDescription } from "./profile-description";
import { CloneProfileDialog } from "./profiles-screen";
import { errorText, HelpText, Screen, type Translate, useLoad, useModuleName } from "./shared";

type Perms = ProfilePermissions;
type Section = "modules" | "other";

/** `camelCase` key to a label ("createTeamFolder" -> "Create team folder"). */
export function humanize(key: string): string {
  const words = key.replace(/([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type ListPath = readonly [string, string?];

type ListRowDef = { id: string; labelKey: MessageKey; path: ListPath; on?: readonly string[] };
type FlagRowDef = { labelKey: MessageKey; group: "tools" | "admin"; key: string };

const IMPORT_EXPORT_ROWS: ListRowDef[] = [
  {
    id: "importRecords",
    labelKey: "access.permissions.rows.importRecords",
    path: ["importModules"],
  },
  { id: "export", labelKey: "access.permissions.rows.export", path: ["exportModules"] },
];
const EMAIL_ROWS: ListRowDef[] = [
  { id: "sendEmail", labelKey: "access.permissions.rows.sendEmail", path: ["email", "send"] },
  { id: "massEmail", labelKey: "access.permissions.rows.massEmail", path: ["email", "mass"] },
  { id: "deleteEmail", labelKey: "access.permissions.rows.deleteEmail", path: ["email", "delete"] },
];
const TOOL_LIST_ROWS: ListRowDef[] = [
  {
    id: "massUpdate",
    labelKey: "access.permissions.rows.massUpdate",
    path: ["tools", "massUpdate"],
  },
  {
    id: "massDelete",
    labelKey: "access.permissions.rows.massDelete",
    path: ["tools", "massDelete"],
  },
  {
    id: "changeOwner",
    labelKey: "access.permissions.rows.changeOwner",
    path: ["tools", "changeOwner"],
  },
  {
    id: "massTransfer",
    labelKey: "access.permissions.rows.massTransfer",
    path: ["tools", "massTransfer"],
  },
  {
    id: "convert",
    labelKey: "access.permissions.rows.convert",
    path: ["tools", "convert"],
    on: ["Leads"],
  },
  { id: "share", labelKey: "access.permissions.rows.share", path: ["tools", "share"] },
  { id: "printView", labelKey: "access.permissions.rows.printView", path: ["tools", "printView"] },
  {
    id: "findAndMerge",
    labelKey: "access.permissions.rows.findAndMerge",
    path: ["tools", "findAndMerge"],
  },
  { id: "lock", labelKey: "access.permissions.rows.lock", path: ["tools", "lock"] },
  {
    id: "enrollInCadence",
    labelKey: "access.permissions.rows.enrollInCadence",
    path: ["tools", "enrollInCadence"],
    on: ["Leads", "Contacts", "Accounts", "Deals"],
  },
];
const TOOL_FLAG_ROWS: FlagRowDef[] = [
  { labelKey: "access.permissions.rows.manageViews", group: "tools", key: "manageViews" },
  { labelKey: "access.permissions.rows.tags", group: "tools", key: "tags" },
  {
    labelKey: "access.permissions.rows.onlyListSubordinates",
    group: "tools",
    key: "onlyListSubordinates",
  },
  { labelKey: "access.permissions.rows.recordTimeline", group: "tools", key: "recordTimeline" },
  { labelKey: "access.permissions.rows.manageDealTeam", group: "tools", key: "manageDealTeam" },
];
const ADMIN_FLAG_ROWS: FlagRowDef[] = [
  { labelKey: "access.permissions.rows.manageMcpServers", group: "admin", key: "manageMcpServers" },
  { labelKey: "access.permissions.rows.userManagement", group: "admin", key: "userManagement" },
  {
    labelKey: "access.permissions.rows.moduleCustomization",
    group: "admin",
    key: "moduleCustomization",
  },
  { labelKey: "access.permissions.rows.manageCurrencies", group: "admin", key: "manageCurrencies" },
  { labelKey: "access.permissions.rows.customizeHome", group: "admin", key: "customizeHome" },
  {
    labelKey: "access.permissions.rows.manageIntegrations",
    group: "admin",
    key: "manageIntegrations",
  },
];
const ADMIN_LIST_ROWS: ListRowDef[] = [
  {
    id: "viewAllRecords",
    labelKey: "access.permissions.rows.viewAllRecords",
    path: ["admin", "viewAllRecords"],
  },
  {
    id: "modifyAllRecords",
    labelKey: "access.permissions.rows.modifyAllRecords",
    path: ["admin", "modifyAllRecords"],
  },
];
const EMAIL_TEMPLATE_ROWS: FlagRowDef[] = [
  { labelKey: "access.permissions.rows.emailSettings", group: "admin", key: "emailSettings" },
  { labelKey: "access.permissions.rows.manageTemplates", group: "admin", key: "manageTemplates" },
];
const AUTOMATION_ROWS: FlagRowDef[] = [
  { labelKey: "access.permissions.rows.manageAutomation", group: "admin", key: "manageAutomation" },
  { labelKey: "access.permissions.rows.manageWebforms", group: "admin", key: "manageWebforms" },
  {
    labelKey: "access.permissions.rows.manageCalendarBooking",
    group: "admin",
    key: "manageCalendarBooking",
  },
  { labelKey: "access.permissions.rows.manageJourneys", group: "admin", key: "manageJourneys" },
  { labelKey: "access.permissions.rows.managePortals", group: "admin", key: "managePortals" },
  {
    labelKey: "access.permissions.rows.manageTeamspace",
    group: "admin",
    key: "manageTeamspace",
  },
  {
    labelKey: "access.permissions.rows.createTeamModule",
    group: "admin",
    key: "createTeamModule",
  },
  { labelKey: "access.permissions.rows.manageAbm", group: "admin", key: "manageAbm" },
];
const DATA_ROWS: FlagRowDef[] = [
  { labelKey: "access.permissions.rows.dataManagement", group: "admin", key: "dataManagement" },
  { labelKey: "access.permissions.rows.manageCompliance", group: "admin", key: "manageCompliance" },
  { labelKey: "access.permissions.rows.manageMotivator", group: "admin", key: "manageMotivator" },
  { labelKey: "access.permissions.rows.manageSandbox", group: "admin", key: "manageSandbox" },
  { labelKey: "access.permissions.rows.managePartners", group: "admin", key: "managePartners" },
  {
    labelKey: "access.permissions.rows.manageIncentives",
    group: "admin",
    key: "manageIncentives",
  },
];

const FEATURE_KEYS: Record<keyof Perms["features"], MessageKey> = {
  reports: "access.permissions.features.reports",
  analytics: "access.permissions.features.analytics",
  documents: "access.permissions.features.documents",
  notes: "access.permissions.features.notes",
  attachments: "access.permissions.features.attachments",
  feeds: "access.permissions.features.feeds",
  cadences: "access.permissions.features.cadences",
  journeys: "access.permissions.features.journeys",
  appointments: "access.permissions.features.appointments",
  forecasts: "access.permissions.features.forecasts",
  priceRules: "access.permissions.features.priceRules",
  productRules: "access.permissions.features.productRules",
  abm: "access.permissions.features.abm",
  mcp: "access.permissions.features.mcp",
};

const ACTION_KEYS: Record<string, MessageKey> = {
  view: "access.permissions.actions.view",
  create: "access.permissions.actions.create",
  edit: "access.permissions.actions.edit",
  delete: "access.permissions.actions.delete",
  manage: "access.permissions.actions.manage",
  complete: "access.permissions.actions.complete",
  reschedule: "access.permissions.actions.reschedule",
  cancel: "access.permissions.actions.cancel",
  schedule: "access.permissions.actions.schedule",
  export: "access.permissions.actions.export",
  createTeamFolder: "access.permissions.actions.createTeamFolder",
  associateTeamFolder: "access.permissions.actions.associateTeamFolder",
  editTeamFolder: "access.permissions.actions.editTeamFolder",
  post: "access.permissions.actions.post",
  getData: "access.permissions.actions.getData",
  executeActions: "access.permissions.actions.executeActions",
};

/** Permission action label; keys added later fall back to the humanized key. */
function actionLabel(key: string, t: Translate): string {
  const messageKey = ACTION_KEYS[key];
  return messageKey ? t(messageKey) : humanize(key);
}

/** Left anchor menu of the profile page, grouped as in the reference. */
export const PROFILE_ANCHORS: {
  groupKey: MessageKey;
  items: { id: string; labelKey: MessageKey }[];
}[] = [
  {
    groupKey: "access.permissions.modulePermissions",
    items: [
      { id: "basic", labelKey: "access.permissions.anchors.basic" },
      { id: "import-export", labelKey: "access.permissions.anchors.importExport" },
      { id: "send-email", labelKey: "access.permissions.anchors.sendEmail" },
      { id: "tools", labelKey: "access.permissions.anchors.tools" },
      { id: "other", labelKey: "access.permissions.anchors.other" },
    ],
  },
  {
    groupKey: "access.permissions.setPermissions",
    items: [
      { id: "administrator-level", labelKey: "access.permissions.anchors.administratorLevel" },
      { id: "email-templates", labelKey: "access.permissions.anchors.emailTemplates" },
      { id: "automation", labelKey: "access.permissions.anchors.automation" },
      { id: "data-management", labelKey: "access.permissions.anchors.dataManagement" },
    ],
  },
];

/** A made module the profile was not given. */
const NO_ACTIONS = { view: false, create: false, edit: false, delete: false };

function moduleList(perms: Perms, path: ListPath): string[] {
  const [a, b] = path;
  const root = perms as unknown as Record<string, unknown>;
  const value = b ? (root[a] as Record<string, string[]>)[b] : root[a];
  return value as string[];
}

function withModuleList(perms: Perms, path: ListPath, next: string[]): Perms {
  const [a, b] = path;
  const draft = structuredClone(perms) as unknown as Record<string, unknown>;
  if (b) (draft[a] as Record<string, string[]>)[b] = next;
  else draft[a] = next;
  return draft as unknown as Perms;
}

/** "Leads, Contacts, Accounts, Deals & 9 more" — the reference's module-list summary. */
export function listSummary(items: readonly string[], t: Translate): string {
  if (items.length === 0) return t("access.permissions.none");
  if (items.length <= 4) return items.join(", ");
  return t("access.permissions.summaryMore", {
    items: items.slice(0, 4).join(", "),
    count: items.length - 4,
  });
}

/** One permission row: name, a toggle and (optionally) the action-summary dropdown. */
function PermissionRow({
  id,
  label,
  on,
  disabled,
  onToggle,
  options,
}: {
  id: string;
  label: string;
  on: boolean;
  disabled: boolean;
  onToggle: (next: boolean) => void;
  options?: { key: string; label: string; checked: boolean; onChange: (next: boolean) => void }[];
}) {
  const t = useUiTranslations();
  const chosen = options?.filter((o) => o.checked).map((o) => o.label) ?? [];
  const summary =
    options && options.length > 6
      ? listSummary(chosen, t)
      : chosen.join(", ") || t("access.permissions.none");
  return (
    <div
      className="grid grid-cols-[minmax(10rem,16rem)_auto_minmax(0,1fr)] items-center gap-6 border-b border-border py-3"
      data-permission-row={id}
    >
      <span className="text-md text-text">{label}</span>
      <Switch label={label} hideLabel isSelected={on} isDisabled={disabled} onChange={onToggle} />
      {options ? (
        <PopoverTrigger>
          <Button
            variant="secondary"
            size="sm"
            aria-label={t("access.permissions.rowActions", { label, summary })}
            isDisabled={!on}
            className="max-w-md justify-between"
          >
            <span className="truncate">{summary}</span>
            <Icons.chevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
          </Button>
          <Popover
            title={t("access.permissions.rowActionsTitle", { label })}
            hideTitle
            placement="bottom start"
          >
            <div className="flex max-h-80 flex-col gap-2 overflow-auto">
              {options.map((option) => (
                <Checkbox
                  key={option.key}
                  label={`${label}: ${option.label}`}
                  isDisabled={disabled}
                  isSelected={option.checked}
                  onChange={option.onChange}
                />
              ))}
            </div>
          </Popover>
        </PopoverTrigger>
      ) : (
        <span />
      )}
    </div>
  );
}

function PermSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={`profile-${id}`} aria-labelledby={`profile-${id}-title`} className="scroll-mt-4">
      <h3 id={`profile-${id}-title`} className="pt-6 pb-2 text-md font-semibold text-text">
        {title}
      </h3>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}

function PermissionsEditor({
  perms,
  onChange,
  editable,
}: {
  perms: Perms;
  onChange: (next: Perms) => void;
  editable: (section: Section) => boolean;
}) {
  const t = useUiTranslations();
  const moduleName = useModuleName();
  const set = (mutate: (draft: Perms) => void) => {
    const draft = structuredClone(perms);
    mutate(draft);
    onChange(draft);
  };
  const basic = editable("modules");
  const other = editable("other");
  const all: string[] = [
    ...useOpenModules(OWNED_MODULES),
    ...useMadeModules().map(({ apiName }) => apiName),
  ];

  // What an app brings is not shown while it is not installed; its rights stay as they are.
  const closedApps = new Set<AppId>(usePermissions()?.closedApps);

  const listRow = (row: ListRowDef) => {
    const stored = moduleList(perms, row.path);
    const selected = stored.filter((module) => !closesModule(closedApps, module));
    const write = (modules: string[]) =>
      onChange(
        withModuleList(perms, row.path, [
          ...modules,
          ...stored.filter((module) => closesModule(closedApps, module)),
        ]),
      );
    return (
      <PermissionRow
        key={row.id}
        id={row.id}
        label={t(row.labelKey)}
        on={selected.length > 0}
        disabled={!other}
        onToggle={(next) => write(next ? [...(row.on ?? all)] : [])}
        options={all.map((module) => ({
          key: module,
          label: moduleName(module),
          checked: selected.includes(module),
          onChange: (next: boolean) =>
            write(
              next
                ? all.filter((m) => m === module || selected.includes(m))
                : selected.filter((m) => m !== module),
            ),
        }))}
      />
    );
  };
  const flagRow = (row: FlagRowDef) =>
    closesRight(closedApps, row.key) ? null : (
      <PermissionRow
        key={row.key}
        id={row.key}
        label={t(row.labelKey)}
        on={(perms[row.group] as Record<string, unknown>)[row.key] as boolean}
        disabled={!other}
        onToggle={(next) =>
          set((d) => {
            (d[row.group] as Record<string, unknown>)[row.key] = next;
          })
        }
      />
    );

  return (
    <div className="flex flex-col" data-testid="profile-permissions">
      <h2 className="text-lg font-semibold text-text">
        {t("access.permissions.modulePermissions")}
      </h2>
      <PermSection id="basic" title={t("access.permissions.sections.basic")}>
        <div data-testid="perm-modules" className="flex flex-col">
          {all.map((name) => {
            const module = name as keyof Perms["modules"];
            const actions = perms.modules[module] ?? NO_ACTIONS;
            return (
              <PermissionRow
                key={module}
                id={module}
                label={moduleName(module)}
                on={Object.values(actions).some(Boolean)}
                disabled={!basic}
                onToggle={(next) =>
                  set((d) => {
                    d.modules[module] = { view: next, create: next, edit: next, delete: next };
                  })
                }
                options={(["view", "create", "edit", "delete"] as const).map((action) => ({
                  key: action,
                  label: actionLabel(action, t),
                  checked: actions[action],
                  onChange: (next: boolean) =>
                    set((d) => {
                      d.modules[module] = { ...actions, [action]: next };
                    }),
                }))}
              />
            );
          })}
        </div>
        <div data-testid="perm-features" className="flex flex-col">
          {(Object.keys(perms.features) as (keyof Perms["features"])[])
            .filter((feature) => !closesFeature(closedApps, feature))
            .map((feature) => {
              const actions = perms.features[feature] as Record<string, boolean>;
              // A right that no tool asks for yet would be a switch that does nothing.
              const keys = Object.keys(actions).filter(
                (key) => key !== "executeActions" || hasExecuteTools(),
              );
              const featureKey = FEATURE_KEYS[feature];
              const label = featureKey ? t(featureKey) : humanize(feature);
              return (
                <PermissionRow
                  key={feature}
                  id={feature}
                  label={label}
                  on={keys.some((key) => actions[key])}
                  disabled={!basic}
                  onToggle={(next) =>
                    set((d) => {
                      const target = d.features[feature] as Record<string, boolean>;
                      for (const key of keys) target[key] = next;
                    })
                  }
                  options={keys.map((key) => ({
                    key,
                    label: actionLabel(key, t),
                    checked: actions[key] as boolean,
                    onChange: (next: boolean) =>
                      set((d) => {
                        (d.features[feature] as Record<string, boolean>)[key] = next;
                      }),
                  }))}
                />
              );
            })}
        </div>
      </PermSection>
      <PermSection id="import-export" title={t("access.permissions.sections.importExport")}>
        {IMPORT_EXPORT_ROWS.map(listRow)}
      </PermSection>
      <PermSection id="send-email" title={t("access.permissions.sections.sendEmail")}>
        {EMAIL_ROWS.map(listRow)}
      </PermSection>
      <PermSection id="tools" title={t("access.permissions.sections.tools")}>
        {TOOL_LIST_ROWS.map(listRow)}
        {TOOL_FLAG_ROWS.map(flagRow)}
      </PermSection>
      <PermSection id="other" title={t("access.permissions.sections.other")}>
        <p className="py-3 text-sm text-text-muted">{t("access.permissions.otherNote")}</p>
      </PermSection>
      <h2 className="pt-8 text-lg font-semibold text-text">
        {t("access.permissions.setPermissions")}
      </h2>
      <PermSection
        id="administrator-level"
        title={t("access.permissions.sections.administratorLevel")}
      >
        <div data-testid="perm-admin" className="flex flex-col">
          {ADMIN_FLAG_ROWS.map(flagRow)}
          {ADMIN_LIST_ROWS.map(listRow)}
        </div>
      </PermSection>
      <PermSection id="email-templates" title={t("access.permissions.sections.emailTemplates")}>
        {EMAIL_TEMPLATE_ROWS.map(flagRow)}
      </PermSection>
      <PermSection id="automation" title={t("access.permissions.sections.automation")}>
        {AUTOMATION_ROWS.map(flagRow)}
      </PermSection>
      <PermSection id="data-management" title={t("access.permissions.sections.dataManagement")}>
        {DATA_ROWS.map(flagRow)}
      </PermSection>
    </div>
  );
}

function AnchorMenu() {
  const t = useUiTranslations();
  return (
    <nav
      aria-label={t("access.profiles.anchorNav")}
      className="sticky top-4 flex w-56 shrink-0 flex-col gap-1 self-start"
    >
      {PROFILE_ANCHORS.map((group) => (
        <div key={group.groupKey} className="flex flex-col gap-1 pb-3">
          <span className="px-3 py-1 text-md font-semibold text-text">{t(group.groupKey)}</span>
          {group.items.map((item) => (
            <a
              key={item.id}
              href={`#profile-${item.id}`}
              className="rounded-md px-6 py-1.5 text-md text-text-muted hover:bg-surface-hover hover:text-text"
            >
              {t(item.labelKey)}
            </a>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function ProfileDetailScreen({
  orgSlug,
  profileId,
}: {
  orgSlug: string;
  profileId: string;
}) {
  const t = useUiTranslations();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const load = useCallback(
    async () => ({ profile: await api.getProfile(profileId), all: await api.listProfiles() }),
    [api, profileId],
  );
  const [state, reload] = useLoad(load);
  return (
    <Screen state={state} title={t("access.profiles.detailTitle")}>
      {({ profile, all }) => (
        <ProfileBody
          key={profile.id}
          orgSlug={orgSlug}
          profile={profile}
          all={all}
          reload={reload}
        />
      )}
    </Screen>
  );
}

function ProfileBody({
  orgSlug,
  profile,
  all,
  reload,
}: {
  orgSlug: string;
  profile: ProfileDetail;
  all: ProfileSummary[];
  reload: () => void;
}) {
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const router = useRouter();
  const t = useUiTranslations();
  const [editingName, setEditingName] = useState(false);
  const [perms, setPerms] = useState<Perms>(profile.permissions);
  const [name, setName] = useState(profile.name);
  const [description, setDescription] = useState(profile.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const system = profile.kind !== "custom";
  const editable = (section: Section) => {
    if (profile.kind === "administrator") return false;
    if (profile.kind === "standard") return section !== "other";
    return true;
  };
  const others = all.filter((p) => p.id !== profile.id);
  const dirty = editingName || JSON.stringify(perms) !== JSON.stringify(profile.permissions);
  const unsaved = useUnsavedChanges(dirty);

  function reset() {
    setName(profile.name);
    setDescription(profile.description ?? "");
    setPerms(profile.permissions);
    setError(null);
    setEditingName(false);
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateProfile(profile.id, {
        ...(system ? {} : { name, description }),
        permissions: perms,
      });
      setName(updated.name);
      setDescription(updated.description ?? "");
      setPerms(updated.permissions);
      setSaved(true);
      setEditingName(false);
      reload();
    } catch (e) {
      setError(errorText(e, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {unsaved.dialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href={`/crm/${orgSlug}/settings/profiles`} aria-label={t("access.profiles.back")}>
            <Icons.arrowLeft aria-hidden="true" className="h-5 w-5" />
          </Link>
          <h2 className="text-lg font-semibold text-text">
            {t("access.profiles.heading", { name: accessName(profile.name, t) })}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <CloneProfileDialog
            orgSlug={orgSlug}
            profiles={all}
            defaultSourceId={profile.id}
            label={t("access.profiles.clone")}
          />
          <Link variant="secondary" href={`/crm/${orgSlug}/settings/users`}>
            {t("access.profiles.viewUsers", { count: profile.memberCount })}
          </Link>
          {system ? null : (
            <Button
              variant="secondary"
              isDisabled={editingName}
              onPress={() => {
                setSaved(false);
                setError(null);
                setEditingName(true);
              }}
            >
              {t("common.actions.edit")}
            </Button>
          )}
          {system ? null : (
            <DialogTrigger>
              <Button variant="danger">{t("common.actions.delete")}</Button>
              <Dialog title={t("access.profiles.deleteProfileTitle")}>
                {({ close }) => (
                  <div className="flex flex-col gap-4">
                    {deleteError ? <Alert variant="danger">{deleteError}</Alert> : null}
                    {profile.memberCount > 0 || profile.hasPendingInvitations ? (
                      <>
                        <p className="text-sm text-text">
                          {profile.memberCount > 0
                            ? t("access.profiles.deleteMembers", { count: profile.memberCount })
                            : t("access.profiles.deletePendingInvitations")}
                        </p>
                        <Select
                          label={t("access.profiles.replacement")}
                          items={others}
                          selectedKey={replacement || null}
                          onSelectionChange={(key) => setReplacement(String(key))}
                        >
                          {(item) => (
                            <SelectItem id={item.id}>{accessName(item.name, t)}</SelectItem>
                          )}
                        </Select>
                      </>
                    ) : (
                      <p className="text-sm text-text">{t("access.profiles.willDelete")}</p>
                    )}
                    <div className="flex justify-end gap-2">
                      <Button variant="secondary" onPress={close}>
                        {t("common.actions.cancel")}
                      </Button>
                      <Button
                        variant="danger"
                        onPress={async () => {
                          try {
                            await api.deleteProfile(profile.id, replacement || undefined);
                            router.push(`/crm/${orgSlug}/settings/profiles`);
                          } catch (e) {
                            setDeleteError(errorText(e, t));
                          }
                        }}
                      >
                        {t("access.profiles.deleteProfile")}
                      </Button>
                    </div>
                  </div>
                )}
              </Dialog>
            </DialogTrigger>
          )}
        </div>
      </div>
      {system ? (
        <Alert variant="info">
          {profile.kind === "administrator"
            ? t("access.profiles.systemAdministrator")
            : t("access.profiles.systemStandard")}
        </Alert>
      ) : null}
      {saved && !dirty ? <Alert variant="success">{t("access.profiles.saved")}</Alert> : null}
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {system ? null : editingName ? (
        <div className="flex max-w-xl flex-col gap-3">
          <TextField
            label={t("access.profiles.profileNameField")}
            value={name}
            onChange={setName}
          />
          <TextArea
            label={t("access.common.description")}
            value={description}
            onChange={setDescription}
          />
        </div>
      ) : (
        <HelpText>{profileDescription(profile, t) || t("access.profiles.noDescription")}</HelpText>
      )}
      <div className="flex gap-8 rounded-lg border border-border bg-surface p-6">
        <AnchorMenu />
        <div className="min-w-0 flex-1">
          <PermissionsEditor
            perms={perms}
            onChange={(next) => {
              setSaved(false);
              setPerms(next);
            }}
            editable={editable}
          />
        </div>
      </div>
      {dirty ? (
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-surface py-3">
          <Button onPress={save} isPending={busy}>
            {t("common.actions.save")}
          </Button>
          <Button variant="secondary" onPress={reset} isDisabled={busy}>
            {t("common.actions.cancel")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
