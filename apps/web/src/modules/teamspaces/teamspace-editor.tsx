"use client";

import type { AudienceChoices } from "@crm/core/audience/model";
import {
  DEFAULT_TEAMSPACE,
  linkIds,
  TEAMSPACE_LIMITS,
  type Teamspace,
  type TeamspaceInput,
  type TeamspaceItem,
} from "@crm/core/teamspaces/model";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { shellNav } from "@/components/shell/nav";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { MultiSelect, type MultiSelectOption } from "@/components/ui/multi-select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useShellLabel } from "@/i18n/shell-labels";
import { usePermissions } from "@/lib/access";
import type { ActionState } from "@/lib/action";
import { moveItem } from "@/modules/analytics/grid-frame";
import { AudiencePicker } from "@/modules/audience/audience-picker";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { problemsOf } from "@/modules/home-pages/share-dialog";
import { createTeamspace, updateTeamspace } from "./actions";
import { sectionItems, sectionLinks } from "./menu";
import { useReadyMenu } from "./ready-menu";
import { TeamspaceIcon, teamspaceName } from "./switcher";

/** Buttons of one row: up, down, and out of the teamspace. */
function RowButtons({
  name,
  index,
  length,
  onMove,
  onRemove,
  removeLabel,
}: {
  name: string;
  index: number;
  length: number;
  onMove(to: number): void;
  onRemove(): void;
  removeLabel: string;
}) {
  const t = useUiTranslations();
  return (
    <>
      <Button
        variant="icon"
        isDisabled={index === 0}
        aria-label={t("teamspaces.moveUp", { name })}
        onPress={() => onMove(index - 1)}
      >
        <Icons.chevronUp className="size-4" aria-hidden />
      </Button>
      <Button
        variant="icon"
        isDisabled={index === length - 1}
        aria-label={t("teamspaces.moveDown", { name })}
        onPress={() => onMove(index + 1)}
      >
        <Icons.chevronDown className="size-4" aria-hidden />
      </Button>
      <Button variant="icon" aria-label={removeLabel} onPress={onRemove}>
        <Icons.close className="size-4" aria-hidden />
      </Button>
    </>
  );
}

export function TeamspaceEditor({
  orgSlug,
  space,
  number,
  userId,
  choices,
}: {
  orgSlug: string;
  space?: Teamspace;
  /** For the name of a new teamspace. */
  number?: number;
  userId: string;
  choices: AudienceChoices;
}) {
  const t = useUiTranslations();
  const label = useShellLabel();
  const router = useRouter();
  const [section] = shellNav.sections;
  const ready = useReadyMenu();
  const menu = section ? ready(section) : { groups: [] };
  const homes = usePermissions()?.teamModules ?? {};
  // A team module is in its own teamspace only.
  const here = ({ id }: { id: string }) =>
    homes[id] === undefined || homes[id].teamspaceId === space?.id;
  const names = new Map(
    sectionLinks(menu)
      .filter(here)
      .map((link) => [link.id, label(link.id, link.label)] as const),
  );
  const isDefault = space?.id === DEFAULT_TEAMSPACE;
  const startsFolder = useSearchParams()?.get("folder") === "new";
  const [draft, setDraft] = useState<TeamspaceInput>(() => ({
    name: space ? space.name : t("teamspaces.untitled", { number: number ?? 1 }),
    description: space?.description ?? "",
    icon: space?.icon ?? "",
    items: [
      ...(space
        ? (space.items ?? sectionItems(menu).filter((item) => item.kind === "folder" || here(item)))
        : []),
      // Asked for in the menu of the teamspace.
      ...(startsFolder
        ? [
            {
              kind: "folder" as const,
              id: crypto.randomUUID(),
              name: t("teamspaces.newFolder"),
              links: [],
            },
          ]
        : []),
    ],
    known: space?.known ?? [],
    adminUserId: space?.adminUserId ?? userId,
    everyone: space?.everyone ?? true,
    subjects: space?.subjects ?? [],
  }));
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [changed] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const list = `/crm/${orgSlug}/settings/teamspace`;
  const { items } = draft;
  const set = (patch: Partial<TeamspaceInput>) => setDraft((now) => ({ ...now, ...patch }));
  const setItem = (index: number, next: TeamspaceItem) =>
    set({ items: items.map((item, at) => (at === index ? next : item)) });
  const folders = items.filter((item) => item.kind === "folder");
  const readyName = (id: string) => {
    const group = section?.groups.find((ready) => ready.id === id);
    return group ? label(id, group.label) : "";
  };
  const folderName = (folder: { id: string; name: string }) =>
    folder.name || (isDefault ? readyName(folder.id) : "");

  const used = useMemo(() => new Set(linkIds(items)), [items]);
  /** Entries that are free, and those already in this place. */
  const options = (own: readonly string[]): MultiSelectOption[] =>
    [...names]
      .filter(([id]) => !used.has(id) || own.includes(id))
      .map(([id, name]) => ({ id, label: name }));
  /** Keeps the order of what stays, puts the new ones last, and never drops what is not shown. */
  const chosen = (own: readonly string[], ids: readonly string[]) => [
    ...own.filter((id) => ids.includes(id) || !names.has(id)),
    ...ids.filter((id) => !own.includes(id)),
  ];
  const rootLinks = items.flatMap((item) => (item.kind === "link" ? [item.id] : []));
  const hidden = linkIds(items).filter((id) => !names.has(id)).length;

  async function save() {
    const missing = [
      ...(draft.name.trim() || isDefault ? [] : [t("teamspaces.problem.name")]),
      ...(folders.every((folder) => folderName(folder).trim())
        ? []
        : [t("teamspaces.problem.folder")]),
      ...(draft.everyone || draft.subjects.length ? [] : [t("teamspaces.problem.people")]),
    ];
    setProblems(missing);
    if (missing.length) return;
    setBusy(true);
    const input = { ...draft, known: isDefault ? [...names.keys()] : [] };
    const result = await (space
      ? updateTeamspace(orgSlug, { id: space.id, revision: space.revision }, input)
      : createTeamspace(orgSlug, input)
    ).catch((): ActionState => ({ status: "error", message: t("common.error") }));
    if (result.status === "error") {
      setBusy(false);
      return setProblems(problemsOf(result));
    }
    await unsaved.settle();
    router.push(list);
    router.refresh();
  }

  const shownName = draft.name || (space ? teamspaceName(space, t) : "");
  const panel = "space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs";
  const row = "flex items-center gap-2 rounded-md border border-border px-3 py-1";

  return (
    <div className="space-y-4">
      <header className={panel}>
        <div className="flex flex-wrap items-center gap-3">
          <TeamspaceIcon icon={draft.icon} name={shownName} />
          <h2 className="grow text-xl font-semibold">
            {t(space ? "teamspaces.edit" : "teamspaces.new")}
          </h2>
          <Button variant="secondary" isDisabled={busy} onPress={() => router.push(list)}>
            {t("common.actions.cancel")}
          </Button>
          <Button isDisabled={busy} onPress={() => void save()}>
            {t("common.actions.save")}
          </Button>
        </div>
        {problems.length > 0 && (
          <ul role="alert" className="text-sm text-danger">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        <div className="grid gap-4 sm:grid-cols-[6rem_1fr_2fr]">
          <Labeled label={t("teamspaces.icon")}>
            <input
              className={controlClass}
              value={draft.icon}
              maxLength={TEAMSPACE_LIMITS.icon}
              onChange={(event) => set({ icon: event.target.value })}
            />
          </Labeled>
          <Labeled label={t("teamspaces.name")}>
            <input
              className={controlClass}
              value={draft.name}
              placeholder={isDefault ? t("teamspaces.defaultName") : undefined}
              maxLength={TEAMSPACE_LIMITS.name}
              onChange={(event) => set({ name: event.target.value })}
            />
          </Labeled>
          <Labeled label={t("teamspaces.description")}>
            <input
              className={controlClass}
              value={draft.description}
              placeholder={t("teamspaces.addDescription")}
              maxLength={TEAMSPACE_LIMITS.description}
              onChange={(event) => set({ description: event.target.value })}
            />
          </Labeled>
        </div>
      </header>

      <section aria-label={t("teamspaces.modules")} className={panel}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <h3 className="text-lg font-semibold">{t("teamspaces.modules")}</h3>
            <p className="text-sm text-text-muted">{t("teamspaces.modulesHint")}</p>
          </div>
          <div className="w-64">
            <MultiSelect
              label={t("teamspaces.addModule")}
              placeholder={t("teamspaces.addModule")}
              options={options(rootLinks)}
              value={rootLinks.filter((id) => names.has(id))}
              onChange={(ids) => {
                const next = chosen(rootLinks, ids);
                set({
                  items: [
                    ...items.filter((item) => item.kind === "folder" || next.includes(item.id)),
                    ...next
                      .filter((id) => !rootLinks.includes(id))
                      .map((id) => ({ kind: "link" as const, id })),
                  ],
                });
              }}
              statusMessage={options(rootLinks).length ? undefined : t("teamspaces.allAdded")}
            />
          </div>
          <Button
            variant="secondary"
            isDisabled={folders.length >= TEAMSPACE_LIMITS.folders}
            onPress={() =>
              set({
                items: [
                  ...items,
                  {
                    kind: "folder",
                    id: crypto.randomUUID(),
                    name: t("teamspaces.newFolder"),
                    links: [],
                  },
                ],
              })
            }
          >
            {t("teamspaces.createFolder")}
          </Button>
        </div>
        {folders.length >= TEAMSPACE_LIMITS.folders && (
          <p className="text-sm text-text-muted">
            {t("teamspaces.folderFull", { max: TEAMSPACE_LIMITS.folders })}
          </p>
        )}
        {hidden > 0 && (
          <p className="text-sm text-text-muted">{t("teamspaces.hiddenKept", { count: hidden })}</p>
        )}
        {items.length === 0 && <p className="text-text-muted">{t("teamspaces.noModules")}</p>}
        <ul className="space-y-2">
          {items.map((item, index) => {
            const buttons = {
              index,
              length: items.length,
              onMove: (to: number) => set({ items: moveItem(items, index, to) }),
              onRemove: () => set({ items: items.filter((other) => other !== item) }),
            };
            if (item.kind === "link") {
              const name = names.get(item.id);
              return (
                name && (
                  <li key={item.id} className={row}>
                    <span className="grow">{name}</span>
                    <RowButtons
                      {...buttons}
                      name={name}
                      removeLabel={t("teamspaces.remove", { name })}
                    />
                  </li>
                )
              );
            }
            const name = folderName(item);
            const setLinks = (links: string[]) => setItem(index, { ...item, links });
            return (
              <li
                key={`folder ${item.id}`}
                className="space-y-2 rounded-md border border-border p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Icons.folder className="size-4 text-primary" aria-hidden />
                  <input
                    className={`${controlClass} max-w-64`}
                    aria-label={t("teamspaces.folderNamed", { name })}
                    placeholder={(isDefault && readyName(item.id)) || t("teamspaces.folderName")}
                    value={item.name}
                    maxLength={TEAMSPACE_LIMITS.name}
                    onChange={(event) => setItem(index, { ...item, name: event.target.value })}
                  />
                  <div className="w-64">
                    <MultiSelect
                      label={t("teamspaces.addToFolder", { name })}
                      placeholder={t("teamspaces.addModule")}
                      options={options(item.links)}
                      value={item.links.filter((id) => names.has(id))}
                      onChange={(ids) => setLinks(chosen(item.links, ids))}
                    />
                  </div>
                  <span className="grow" />
                  <RowButtons
                    {...buttons}
                    name={name}
                    removeLabel={t("teamspaces.deleteFolder", { name })}
                  />
                </div>
                {item.links.length === 0 && (
                  <p className="text-sm text-text-muted">{t("teamspaces.emptyFolder")}</p>
                )}
                <ul className="space-y-1 pl-6">
                  {item.links.map((id, at) => {
                    const linkName = names.get(id);
                    return (
                      linkName && (
                        <li key={id} className={row}>
                          <span className="grow">{linkName}</span>
                          <RowButtons
                            name={linkName}
                            index={at}
                            length={item.links.length}
                            onMove={(to) => setLinks(moveItem(item.links, at, to))}
                            onRemove={() => setLinks(item.links.filter((other) => other !== id))}
                            removeLabel={t("teamspaces.remove", { name: linkName })}
                          />
                        </li>
                      )
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label={t("teamspaces.permissions")} className={panel}>
        <h3 className="text-lg font-semibold">{t("teamspaces.permissions")}</h3>
        <div className="max-w-md">
          <Labeled label={t("teamspaces.admin")}>
            <select
              className={controlClass}
              value={draft.adminUserId}
              onChange={(event) => set({ adminUserId: event.target.value })}
            >
              {!choices.user.some(({ id }) => id === draft.adminUserId) && (
                <option value={draft.adminUserId} />
              )}
              {choices.user.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
          <p className="pt-1 text-sm text-text-muted">{t("teamspaces.adminHint")}</p>
        </div>
        {isDefault ? (
          <p className="text-sm text-text-muted">{t("teamspaces.defaultAccess")}</p>
        ) : (
          <fieldset className="space-y-3">
            <legend className="pb-1 text-sm">{t("teamspaces.access")}</legend>
            {[true, false].map((everyone) => (
              <label key={String(everyone)} className="mr-6 inline-flex items-center gap-2">
                <input
                  type="radio"
                  name="teamspace-access"
                  checked={draft.everyone === everyone}
                  onChange={() => set({ everyone })}
                />
                {t(everyone ? "teamspaces.everyone" : "teamspaces.selected")}
              </label>
            ))}
            {!draft.everyone && (
              <AudiencePicker
                choices={choices}
                value={draft.subjects}
                onChange={(subjects) => set({ subjects })}
              />
            )}
          </fieldset>
        )}
      </section>
      {unsaved.dialog}
    </div>
  );
}
