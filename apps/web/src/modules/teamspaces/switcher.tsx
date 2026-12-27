"use client";

import { DEFAULT_TEAMSPACE, initials, type TeamspaceMenu } from "@crm/core/teamspaces/model";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { chooseTeamspace } from "./actions";
import { useTeamspaces } from "./context";

export function TeamspaceIcon({ icon, name, size }: { icon: string; name: string; size?: "card" }) {
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center bg-success font-semibold text-success-text ${
        size === "card"
          ? "size-(--size-settings-teamspace-icon) rounded-(--radius-settings-card) text-lg"
          : "size-6 rounded-md text-xs"
      }`}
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

/** Chooses the teamspace of the menu; the pencil of a row changes that teamspace. */
export function TeamspaceSwitcher({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { spaces, current } = useTeamspaces();
  const [isOpen, setOpen] = useState(false);
  const open = spaces.find(({ id }) => id === current) ?? spaces[0];
  if (!open) return null;
  const name = teamspaceName(open, t);

  const choose = (id: string) =>
    startTransition(async () => {
      const result = await chooseTeamspace(orgSlug, id).catch(
        (): ActionState => ({ status: "error", message: t("common.error") }),
      );
      if (result.status === "error") toast({ variant: "danger", title: result.message });
      router.refresh();
    });

  return (
    <PopoverTrigger isOpen={isOpen} onOpenChange={setOpen}>
      <Button
        variant="rail"
        isDisabled={pending}
        aria-label={t("teamspaces.switch", { name })}
        className="h-full min-w-0 max-w-full gap-2 px-1"
      >
        <TeamspaceIcon icon={open.icon} name={name} />
        <span className="truncate">{name}</span>
        <Icons.productCaretDown
          aria-hidden
          className="h-[calc(var(--size-rail-product-caret)/2)] w-(--size-rail-product-caret) shrink-0 text-rail-text"
        />
      </Button>
      <Popover
        title={t("teamspaces.choose")}
        hideTitle
        placement="bottom start"
        contentClassName="w-72 !p-1"
      >
        <ul>
          {spaces.map((space) => {
            const label = teamspaceName(space, t);
            return (
              <li key={space.id} className="flex items-center">
                <Button
                  variant="ghost"
                  aria-current={space.id === open.id ? "true" : undefined}
                  className="min-w-0 flex-1 justify-start gap-2 px-2 font-normal"
                  onPress={() => {
                    setOpen(false);
                    if (space.id !== open.id) choose(space.id);
                  }}
                >
                  <TeamspaceIcon icon={space.icon} name={label} />
                  <span className="truncate">{label}</span>
                </Button>
                {space.canEdit && (
                  <Link
                    variant="icon"
                    aria-label={t("teamspaces.editNamed", { name: label })}
                    href={`/crm/${orgSlug}/settings/teamspace/${space.id}`}
                    onPress={() => setOpen(false)}
                    className="size-8 shrink-0"
                  >
                    <Icons.timelinePencil aria-hidden className="size-4" />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </Popover>
    </PopoverTrigger>
  );
}
