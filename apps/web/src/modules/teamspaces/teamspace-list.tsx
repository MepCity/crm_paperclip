"use client";

import type { AudienceChoices } from "@crm/core/audience/model";
import {
  DEFAULT_TEAMSPACE,
  linkIds,
  TEAMSPACE_LIMITS,
  type Teamspace,
} from "@crm/core/teamspaces/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { shellNav } from "@/components/shell/nav";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { UserAvatarPlaceholder } from "@/components/ui/user-avatar-placeholder";
import { useUiTranslations } from "@/i18n/client-provider";
import { useShellLabel } from "@/i18n/shell-labels";
import type { ActionState } from "@/lib/action";
import { AudienceSummary } from "@/modules/audience/audience-picker";
import { deleteTeamspace, reorderTeamspaces } from "./actions";
import { sectionItems, sectionLinks } from "./menu";
import { useReadyMenu } from "./ready-menu";
import { TeamspaceIcon, teamspaceName } from "./switcher";

/** Names of the entries of a teamspace, as far as the reader can open them. */
function useLinkNames(): (space: Teamspace) => string[] {
  const label = useShellLabel();
  const [section] = shellNav.sections;
  const ready = useReadyMenu();
  const menu = section && ready(section);
  const links = new Map(menu ? sectionLinks(menu).map((link) => [link.id, link]) : []);
  return ({ items }) =>
    linkIds(items ?? (menu ? sectionItems(menu) : [])).flatMap((id) => {
      const link = links.get(id);
      return link ? [label(link.id, link.label)] : [];
    });
}

export function TeamspaceList({
  orgSlug,
  spaces,
  choices,
  isManager,
}: {
  orgSlug: string;
  spaces: readonly Teamspace[];
  choices: AudienceChoices;
  isManager: boolean;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const namesOf = useLinkNames();
  const [shown, setShown] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Teamspace | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const base = `/crm/${orgSlug}/settings/teamspace`;
  const full = spaces.length >= TEAMSPACE_LIMITS.teamspaces;
  const own = spaces.filter(({ id }) => id !== DEFAULT_TEAMSPACE).map(({ id }) => id);

  async function run(work: Promise<ActionState>): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    const result = await work.catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    if (result.status === "error") setProblem(result.message);
    router.refresh();
    return result.status !== "error";
  }
  function move(id: string, by: number) {
    const from = own.indexOf(id);
    const next = own.filter((other) => other !== id);
    next.splice(from + by, 0, id);
    void run(reorderTeamspaces(orgSlug, next));
  }

  return (
    <section
      aria-label={t("teamspaces.title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold text-text">{t("teamspaces.heading")}</h2>
          <p className="mt-1 text-md text-text-muted">{t("teamspaces.intro")}</p>
        </div>
        {isManager && (
          <Button isDisabled={full} onPress={() => router.push(`${base}/create`)}>
            {t("teamspaces.new")}
          </Button>
        )}
      </div>
      {isManager && full && (
        <p className="text-sm text-text-muted">
          {t("teamspaces.full", { max: TEAMSPACE_LIMITS.teamspaces })}
        </p>
      )}
      {problem && !deleting && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      <ul className="flex flex-wrap gap-4">
        {spaces.map((space) => {
          const name = teamspaceName(space, t);
          const isDefault = space.id === DEFAULT_TEAMSPACE;
          const at = own.indexOf(space.id);
          const open = shown === space.id;
          return (
            <li
              key={space.id}
              className="flex w-(--size-settings-teamspace-card) max-w-full min-w-0 flex-col rounded-(--radius-settings-card) border border-border"
            >
              <div className="flex flex-1 flex-col gap-3 p-4">
                <div className="min-h-6">
                  {isDefault && (
                    <span className="inline-flex rounded-full border border-border px-2 py-0.5 text-xs font-semibold text-text">
                      {t("teamspaces.default")}
                    </span>
                  )}
                </div>
                <div className="space-y-2 text-center">
                  <TeamspaceIcon icon={space.icon} name={name} size="card" />
                  <h3 className="break-words font-semibold">
                    <Link href={`${base}/${space.id}`}>{name}</Link>
                  </h3>
                  <p className="line-clamp-2 break-words text-sm text-text-muted">
                    {space.description || (isDefault ? t("teamspaces.defaultDescription") : "")}
                  </p>
                </div>
                <dl className="text-sm">
                  <div>
                    <dt className="sr-only">{t("teamspaces.access")}</dt>
                    <dd className="flex items-center gap-2">
                      <Icons.users className="size-4 shrink-0 text-text-muted" aria-hidden />
                      {space.everyone ? (
                        t("teamspaces.everyone")
                      ) : (
                        <AudienceSummary choices={choices} value={space.subjects} />
                      )}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    variant="icon"
                    aria-label={t("teamspaces.showModules", { name })}
                    aria-expanded={open}
                    onPress={() => setShown(open ? null : space.id)}
                  >
                    <Icons.info className="size-4" aria-hidden />
                  </Button>
                  {isManager && !isDefault && own.length > 1 && (
                    <>
                      <Button
                        variant="icon"
                        isDisabled={busy || at === 0}
                        aria-label={t("teamspaces.moveUp", { name })}
                        onPress={() => move(space.id, -1)}
                      >
                        <Icons.chevronUp className="size-4" aria-hidden />
                      </Button>
                      <Button
                        variant="icon"
                        isDisabled={busy || at === own.length - 1}
                        aria-label={t("teamspaces.moveDown", { name })}
                        onPress={() => move(space.id, 1)}
                      >
                        <Icons.chevronDown className="size-4" aria-hidden />
                      </Button>
                    </>
                  )}
                  <Link
                    href={`${base}/${space.id}`}
                    aria-label={t("teamspaces.editNamed", { name })}
                  >
                    {t("common.actions.edit")}
                  </Link>
                  {!isDefault && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("teamspaces.deleteNamed", { name })}
                      onPress={() => {
                        setProblem(null);
                        setDeleting(space);
                      }}
                    >
                      {t("common.actions.delete")}
                    </Button>
                  )}
                </div>
                {open && (
                  <p className="break-words text-sm text-text-muted">
                    {namesOf(space).join(", ") || t("teamspaces.noModules")}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 rounded-b-(--radius-settings-card) bg-settings-nav-pill px-4 py-2">
                <UserAvatarPlaceholder />
                <dl className="min-w-0 break-words text-sm">
                  <dt className="text-text-muted">{t("teamspaces.admin")}</dt>
                  <dd>
                    {choices.user.find(({ id }) => id === space.adminUserId)?.name ??
                      t("teamspaces.noAdmin")}
                  </dd>
                </dl>
              </div>
            </li>
          );
        })}
      </ul>
      {deleting && (
        <ConfirmDialog
          tone="danger"
          isOpen
          onOpenChange={(open) => !open && setDeleting(null)}
          title={t("teamspaces.deleteTitle")}
          message={t("teamspaces.deleteText", { name: deleting.name })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          errorMessage={problem}
          onConfirm={async () => {
            if (await run(deleteTeamspace(orgSlug, deleting.id))) setDeleting(null);
          }}
        />
      )}
    </section>
  );
}
