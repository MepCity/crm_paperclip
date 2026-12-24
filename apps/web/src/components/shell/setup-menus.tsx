"use client";

import type { ClientPermissions } from "@crm/core/access";
import { isAutomationModule } from "@crm/core/automation/model";
import { isMadeModule } from "@crm/core/records/made-modules";
import type { TeamspaceMenu } from "@crm/core/teamspaces/model";
import { WEBFORM_MODULES } from "@crm/core/webforms/types";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { type Icon, Icons } from "@/components/ui/icon";
import { Menu, MenuDivider, MenuItem, MenuSection, MenuTrigger } from "@/components/ui/menu";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { configuresModule, useAdminPermission, usePermissions } from "@/lib/access";
import { isAllowedSettingsModule } from "@/modules/settings-modules/fields-model";

interface Entry {
  /** A message below `teamModules.menu`. */
  id: string;
  path: string;
}
export interface EntryGroup {
  id: "access" | "shape" | "interface" | "rules" | "automation";
  entries: Entry[];
}

/** The settings pages of one module that this person may open, in the order of the reference. */
export function moduleSetup(module: string, permissions: ClientPermissions | null): EntryGroup[] {
  const made = isMadeModule(module);
  if (!permissions || (!made && !isAllowedSettingsModule(module))) return [];
  if (!configuresModule(permissions, module)) return [];
  const { admin } = permissions;
  const team = permissions.teamModules?.[module] !== undefined;
  const automated = isAutomationModule(module);
  const own = `modules/${encodeURIComponent(module)}`;
  const of = (page: string) => `${page}?${new URLSearchParams({ module })}`;
  const when = (open: boolean, ...entries: Entry[]) => (open ? entries : []);
  const groups: EntryGroup[] = [
    {
      id: "access",
      entries: when(
        team,
        { id: "profiles", path: `${own}/profiles` },
        { id: "users", path: `${own}/users` },
      ),
    },
    {
      id: "shape",
      entries: [
        { id: "fields", path: `${own}/fields` },
        { id: "layouts", path: `${own}/layouts` },
        { id: "buttons", path: `${own}/buttons` },
      ],
    },
    {
      id: "interface",
      entries: [
        ...when(
          admin.moduleCustomization,
          { id: "canvas", path: "canvas" },
          ...when(automated, { id: "wizards", path: "wizard" }),
        ),
        ...when(admin.manageWebforms && (WEBFORM_MODULES as readonly string[]).includes(module), {
          id: "webforms",
          path: "webforms",
        }),
      ],
    },
    {
      id: "rules",
      entries: [
        { id: "layoutRules", path: `${own}/layout-rules` },
        { id: "validationRules", path: `${own}/validation-rules` },
        ...when(permissions.profile.kind === "administrator", {
          id: "clientScripts",
          path: "client-script",
        }),
      ],
    },
    {
      id: "automation",
      entries: when(
        admin.manageAutomation && automated,
        { id: "workflowRules", path: of("workflow-rules") },
        { id: "assignmentRules", path: "assignment-rules" },
        { id: "blueprint", path: of("blueprint") },
        { id: "approvals", path: "approval-processes" },
        { id: "connected", path: "connected-workflow" },
      ),
    },
  ];
  return groups.filter(({ entries }) => entries.length > 0);
}

/** Shows with the pointer or the keyboard on its row, and while its menu is open. */
const quiet =
  "size-6 shrink-0 text-rail-text opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 aria-expanded:opacity-100";

export function ModuleSetupMenu({
  orgSlug,
  module,
  name,
}: {
  orgSlug: string;
  module: string;
  name: string;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const groups = moduleSetup(module, usePermissions());
  if (!groups.length) return null;
  const paths = new Map(groups.flatMap(({ entries }) => entries.map(({ id, path }) => [id, path])));
  const text = (key: string) => t(`teamModules.menu.${key}` as MessageKey);
  return (
    <MenuTrigger>
      <Button
        variant="railIcon"
        size="compact"
        aria-label={t("teamModules.menu.module", { name })}
        className={quiet}
      >
        <Icons.ellipsis className="size-4" aria-hidden />
      </Button>
      <Menu
        aria-label={t("teamModules.menu.module", { name })}
        onAction={(id) => router.push(`/crm/${orgSlug}/settings/${paths.get(String(id))}`)}
      >
        {groups.map(({ id, entries }) => (
          <MenuSection key={id} aria-label={text(`groups.${id}`)}>
            {entries.map((entry) => (
              <MenuItem key={entry.id} id={entry.id}>
                {text(entry.id)}
              </MenuItem>
            ))}
          </MenuSection>
        ))}
      </Menu>
    </MenuTrigger>
  );
}

interface SpaceEntry {
  id: string;
  icon: Icon;
  label: string;
  path: string;
}

/** What can be done with the open teamspace, or with one of its folders. */
export function TeamspaceMenuButton({
  orgSlug,
  space,
  name,
  folder,
  canManage,
}: {
  orgSlug: string;
  space: TeamspaceMenu;
  /** Of the folder where there is one. */
  name: string;
  folder?: string;
  /** Whether the person changes any teamspace. */
  canManage: boolean;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const makesSpaces = useAdminPermission("manageTeamspace");
  const makesModules = useAdminPermission("createTeamModule");
  const base = `/crm/${orgSlug}/settings`;
  const known = space.items?.some((item) => item.kind === "folder" && item.id === folder);
  const place = new URLSearchParams({
    moduleType: "team",
    teamspace: space.id,
    ...(folder && known ? { folder } : {}),
  });
  const create: SpaceEntry = {
    id: "new",
    icon: Icons.plus,
    label: t("teamModules.new"),
    path: `${base}/modules/create?${place}`,
  };
  const change = (id: "createFolder" | "addModule"): SpaceEntry => ({
    id,
    icon: id === "createFolder" ? Icons.folderPlus : Icons.gridPlus,
    label: t(`teamModules.menu.${id}` as MessageKey),
    path: `${base}/teamspace/${space.id}${id === "createFolder" ? "?folder=new" : ""}`,
  });
  // The folders of the untouched menu are not stored, so nothing can be made in one of them.
  const offersNew = makesModules && (folder === undefined || known);
  const groups: SpaceEntry[][] = (
    folder
      ? [[...(space.canEdit ? [change("addModule")] : []), ...(offersNew ? [create] : [])]]
      : [
          [
            ...(makesSpaces
              ? [
                  {
                    id: "newTeamspace",
                    icon: Icons.plus,
                    label: t("teamModules.menu.newTeamspace"),
                    path: `${base}/teamspace/create`,
                  },
                ]
              : []),
            ...(space.canEdit ? [change("createFolder"), change("addModule")] : []),
          ],
          [
            ...(space.canEdit
              ? [
                  {
                    id: "manageTeamspace",
                    icon: Icons.settings,
                    label: t("teamModules.menu.manageTeamspace", { name }),
                    path: `${base}/teamspace/${space.id}`,
                  },
                ]
              : []),
            ...(canManage
              ? [
                  {
                    id: "viewTeamspaces",
                    icon: Icons.eye,
                    label: t("teamModules.menu.viewTeamspaces"),
                    path: `${base}/teamspace`,
                  },
                ]
              : []),
          ],
        ]
  ).filter((group) => group.length > 0);
  const entries = groups.flat();
  if (!entries.length) return null;
  const label = t(folder ? "teamModules.menu.folder" : "teamModules.menu.teamspace", { name });
  const Trigger = folder ? Icons.plus : Icons.ellipsis;
  return (
    <MenuTrigger>
      <Button
        variant="railIcon"
        size="compact"
        aria-label={label}
        className={folder ? quiet : "size-6 shrink-0 text-rail-text"}
      >
        <Trigger className="size-4" aria-hidden />
      </Button>
      <Menu
        aria-label={label}
        widthPx={260}
        onAction={(id) => {
          const entry = entries.find((one) => one.id === id);
          if (entry) router.push(entry.path);
        }}
      >
        {groups.flatMap((group, at) => [
          ...(at ? [<MenuDivider key="divider" />] : []),
          ...group.map(({ id, label: entry, icon: Glyph }) => (
            <MenuItem key={id} id={id} textValue={entry} className="flex items-center gap-2">
              <Glyph className="size-4 shrink-0" aria-hidden />
              {entry}
            </MenuItem>
          )),
        ])}
      </Menu>
    </MenuTrigger>
  );
}
