"use client";

import { DEFAULT_TEAMSPACE, initials, type TeamspaceMenu } from "@crm/core/teamspaces/model";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { chooseTeamspace } from "./actions";
import { useTeamspaces } from "./context";

export function TeamspaceIcon({ icon, name }: { icon: string; name: string }) {
  return (
    <span
      aria-hidden
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-text"
    >
      {icon || initials(name)}
    </span>
  );
}

/** The ready-made teamspace has a translated name until somebody gives it another one. */
export const teamspaceName = (
  { id, name }: Pick<TeamspaceMenu, "id" | "name">,
  t: ReturnType<typeof useUiTranslations>,
): string => name || (id === DEFAULT_TEAMSPACE ? t("teamspaces.defaultName") : "");

/** Chooses the teamspace of the menu; it stands in the place of the plain heading. */
export function TeamspaceSwitcher({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { spaces, current } = useTeamspaces();
  const open = spaces.find(({ id }) => id === current) ?? spaces[0];
  if (!open) return null;
  const name = teamspaceName(open, t);
  const settings = `/crm/${orgSlug}/settings/teamspace`;

  const choose = (id: string) =>
    startTransition(async () => {
      const result = await chooseTeamspace(orgSlug, id).catch(
        (): ActionState => ({ status: "error", message: t("common.error") }),
      );
      if (result.status === "error") toast({ variant: "danger", title: result.message });
      router.refresh();
    });

  return (
    <MenuTrigger>
      <Button
        variant="rail"
        isDisabled={pending}
        aria-label={t("teamspaces.switch", { name })}
        className="h-full min-w-0 max-w-full gap-2 px-1"
      >
        <TeamspaceIcon icon={open.icon} name={name} />
        <span className="truncate">{name}</span>
        <Icons.chevronDown aria-hidden className="size-3 shrink-0" />
      </Button>
      <Menu
        aria-label={t("teamspaces.choose")}
        onAction={(key) => {
          const id = String(key);
          if (id === "edit") router.push(`${settings}/${open.id}`);
          else if (id === "manage") router.push(settings);
          else if (id !== `space ${open.id}`) choose(id.slice("space ".length));
        }}
      >
        {[
          ...spaces.map((space) => (
            <MenuItem key={space.id} id={`space ${space.id}`} textValue={teamspaceName(space, t)}>
              <span className="flex items-center gap-2">
                <TeamspaceIcon icon={space.icon} name={teamspaceName(space, t)} />
                <span className="grow">{teamspaceName(space, t)}</span>
                {space.id === open.id && <Icons.check aria-hidden className="size-4" />}
              </span>
            </MenuItem>
          )),
          ...(open.canEdit
            ? [
                <MenuItem key="edit" id="edit">
                  {t("teamspaces.editThis")}
                </MenuItem>,
              ]
            : []),
          ...(spaces.some(({ canEdit }) => canEdit)
            ? [
                <MenuItem key="manage" id="manage">
                  {t("teamspaces.manage")}
                </MenuItem>,
              ]
            : []),
        ]}
      </Menu>
    </MenuTrigger>
  );
}
