"use client";

import type { CustomCommand } from "@crm/core/command-window/model";
import { useRouter } from "next/navigation";
import {
  createRecordsNav,
  isNavLinkAllowed,
  isSettingsPageAllowed,
  type NavConfig,
  type NavLink,
} from "@/components/shell/nav";
import { Icons } from "@/components/ui/icon";
import { english, type MessageKey, translator } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { shellLabelKeys, useShellLabel } from "@/i18n/shell-labels";
import { usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { moduleCreatePath } from "@/lib/crm-paths";
import { useMadeModules } from "@/lib/made-modules-context";
import { setupCategories } from "@/modules/setup/setup-data";
import { askStickyNotes } from "@/modules/sticky-notes/events";
import { useReadyMenu } from "@/modules/teamspaces/ready-menu";
import type { CommandEntry } from "./entries";

// Both languages find every command, whichever the interface shows.
const texts = [translator("en"), translator("tr")];
const inBoth = (key: MessageKey) => texts.map((text) => text(key));

/** The names of a menu row in both languages; one the organization gave stays as it is. */
function namesOf(id: string, label: string): string[] {
  const key = shellLabelKeys[id];
  return key && english.shell[key] === label ? inBoth(`shell.${key}` as MessageKey) : [label];
}

/** Everything this person can do from the command window, except to search records. */
export function useCommandEntries({
  orgSlug,
  config,
  commands,
  runCommand,
  openReminders,
  openShortcuts,
}: {
  orgSlug: string;
  /** The menu as the shell shows it, without what is switched off. */
  config: NavConfig;
  commands: readonly CustomCommand[];
  runCommand: (id: string) => void;
  openReminders: () => void;
  openShortcuts: () => void;
}): CommandEntry[] {
  const t = useUiTranslations();
  const label = useShellLabel();
  const permissions = usePermissions();
  const made = useMadeModules();
  const ready = useReadyMenu();
  const router = useRouter();
  const visit = (href: string) => () => router.push(href);

  const pages = new Map<string, NavLink>();
  for (const link of [
    ...config.links.filter((one) => isNavLinkAllowed(one, permissions)),
    ...config.sections.flatMap((section) => {
      const { groups, links } = ready(section);
      return [...groups.flatMap((group) => group.links), ...(links ?? [])];
    }),
  ])
    pages.set(link.id, link);

  const goWords = inBoth("commands.goWord");
  const createWords = inBoth("commands.createWord");
  const settingsWords = inBoth("commands.settingsWord");
  const action = (
    id: string,
    key: "newNote" | "notes" | "reminders" | "shortcuts",
    icon: CommandEntry["icon"],
    run: () => void,
  ): CommandEntry => ({
    id: `do:${id}`,
    group: "do",
    label: t(`commands.${key}`),
    words: inBoth(`commands.${key}`),
    ...(icon ? { icon } : {}),
    run,
  });
  return [
    ...commands.map(
      ({ id, name, description, keys }): CommandEntry => ({
        id: `script:${id}`,
        group: "script",
        label: name,
        ...(description ? { hint: description } : {}),
        icon: Icons.command,
        words: [description],
        keys,
        run: () => runCommand(id),
      }),
    ),
    action("note", "newNote", Icons.stickyNote, () => askStickyNotes({ action: "create" })),
    action("notes", "notes", Icons.stickyNote, () => askStickyNotes({ action: "list" })),
    action("reminders", "reminders", Icons.clock, openReminders),
    action("shortcuts", "shortcuts", Icons.command, openShortcuts),
    ...[...pages.values()].map(
      (link): CommandEntry => ({
        id: `go:${link.id}`,
        group: "go",
        label: label(link.id, link.label),
        icon: link.icon,
        words: [...namesOf(link.id, link.label), ...goWords],
        run: visit(link.href(orgSlug)),
      }),
    ),
    ...(
      [
        ["calendar", "commands.calendar", Icons.calendar, "calendar"],
        ["settings", "commands.settingsHome", Icons.settings, "settings"],
      ] as const
    ).map(
      ([id, key, icon, path]): CommandEntry => ({
        id: `go:${id}`,
        group: "go",
        label: t(key),
        icon,
        words: [...inBoth(key), ...goWords, ...(id === "settings" ? settingsWords : [])],
        run: visit(`/crm/${orgSlug}/${path}`),
      }),
    ),
    ...[
      ...createRecordsNav.map(({ id, label: name, path }) => ({ id, name, href: path(orgSlug) })),
      ...made
        .filter(({ hidden }) => !hidden)
        .map(({ apiName, singular }) => ({
          id: apiName,
          name: singular,
          href: moduleCreatePath(orgSlug, apiName),
        })),
    ]
      .filter(
        ({ id }) =>
          moduleAllows(permissions, id, "view") && moduleAllows(permissions, id, "create"),
      )
      .map(
        ({ id, name, href }): CommandEntry => ({
          id: `create:${id}`,
          group: "create",
          label: t("commands.createNamed", { name: label(id, name) }),
          icon: Icons.plus,
          words: [...namesOf(id, name), ...createWords],
          run: visit(href),
        }),
      ),
    ...setupCategories.flatMap(({ id: category, items }) =>
      items.flatMap(({ id, href, disabled, aliases = [] }): CommandEntry[] => {
        if (disabled || !href || !isSettingsPageAllowed(id, permissions)) return [];
        const key = `setup.items.${id}` as MessageKey;
        return [
          {
            id: `settings:${id}`,
            group: "settings",
            label: t(key),
            hint: t(`setup.categories.${category}` as MessageKey),
            icon: Icons.settings,
            words: [...inBoth(key), ...aliases, ...settingsWords],
            run: visit(href(orgSlug)),
          },
        ];
      }),
    ),
  ];
}
