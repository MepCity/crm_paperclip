"use client";

import type { AppId, MenuAppId } from "@crm/core/apps/model";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { APP_NAME } from "@/app-info";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { type Icon, Icons } from "@/components/ui/icon";
import {
  Menu,
  MenuDivider,
  MenuHeading,
  MenuItem,
  MenuSection,
  MenuTrigger,
} from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { installAppAction, listInstalledApps, removeAppAction } from "./app-actions";
import type { Workspace } from "./nav";
import { usePanelOpening } from "./panel-opening";

const LOOKS: Readonly<Record<Workspace | "voc" | "projects", { icon: Icon; color: string }>> = {
  crm: { icon: Icons.building, color: "bg-primary text-primary-text" },
  abm: { icon: Icons.target, color: "bg-accent-pink text-primary-text" },
  voc: { icon: Icons.messageSquare, color: "bg-accent-pink text-primary-text" },
  incentives: { icon: Icons.wallet, color: "bg-success text-primary-text" },
  prm: { icon: Icons.handshake, color: "bg-accent-purple text-primary-text" },
  projects: { icon: Icons.projects, color: "bg-success text-primary-text" },
};

export function AppMark({ app, large = false }: { app: keyof typeof LOOKS; large?: boolean }) {
  const { icon: Glyph, color } = LOOKS[app];
  return (
    <span
      aria-hidden
      className={`inline-flex ${large ? "size-(--size-rail-product-mark)" : "size-6"} shrink-0 items-center justify-center rounded-md ${color}`}
    >
      <Glyph className="size-4" />
    </span>
  );
}

/** An app whose workspace this person can open, and its first page. */
export interface OpenApp {
  id: MenuAppId;
  href: string;
}

/** Chooses the workspace, and lets an administrator install and remove apps (ADR 0059). */
export function AppMenu({
  orgSlug,
  current,
  apps,
  installed,
  isAdministrator,
}: {
  orgSlug: string;
  current: Workspace;
  apps: readonly OpenApp[];
  installed: readonly MenuAppId[];
  isAdministrator: boolean;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const panelOpening = usePanelOpening();
  const [installing, setInstalling] = useState<MenuAppId | null>(null);
  const [managing, setManaging] = useState(false);
  const name = (app: Workspace) =>
    app === "crm" ? t("shell.appCrm") : t(`shell.appMenu.names.${app}`);
  const row = (app: Workspace) => (
    <>
      <AppMark app={app} />
      <span className="flex-1 truncate">{name(app)}</span>
    </>
  );
  return (
    <>
      <MenuTrigger onOpenChange={(open) => open && panelOpening()}>
        <Button
          variant="rail"
          size="selector"
          aria-label={t("shell.appMenu.label", {
            name: current === "crm" ? APP_NAME : name(current),
          })}
          className="h-(--size-rail-product-selector-height) min-w-0 gap-(--size-rail-product-gap)"
        >
          <AppMark app={current} large />
          <span className="truncate">{current === "crm" ? APP_NAME : name(current)}</span>
          <Icons.productCaretDown
            className="h-[calc(var(--size-rail-product-caret)/2)] w-(--size-rail-product-caret) shrink-0 text-rail-text"
            aria-hidden
          />
        </Button>
        <Menu
          appearance="measured"
          popoverClassName="shell-app-menu"
          tall
          placement="bottom start"
          aria-label={t("shell.apps")}
          onAction={(key) => {
            if (key === "manage") setManaging(true);
            else if (key === "crm") router.push(`/crm/${orgSlug}`);
            else {
              const open = apps.find(({ id }) => id === key);
              // A page that was not found before the app was there stays so until it is loaded anew.
              if (open?.href === window.location.pathname) window.location.reload();
              else if (open) router.push(open.href);
              else setInstalling(key as MenuAppId);
            }
          }}
        >
          <MenuSection aria-label={t("shell.apps")} selectionMode="single" selectedKeys={[current]}>
            {(["crm", ...apps.map(({ id }) => id)] as const).map((app) => (
              <MenuItem appearance="measured" id={app} key={app} textValue={name(app)}>
                {({ isSelected }) => (
                  <>
                    {row(app)}
                    {isSelected && (
                      <Icons.success className="size-4 shrink-0 text-primary" aria-hidden />
                    )}
                  </>
                )}
              </MenuItem>
            ))}
          </MenuSection>
          {isAdministrator && (
            <MenuSection>
              <MenuHeading>{t("shell.appMenu.ready")}</MenuHeading>
              {(["abm", "voc", "incentives", "prm"] as const)
                .filter((app) => app === "voc" || !installed.includes(app))
                .map((app) => (
                  <MenuItem
                    appearance="measured"
                    id={app}
                    key={app}
                    textValue={t(`shell.appMenu.names.${app}`)}
                    {...(app === "voc"
                      ? {
                          laterModule: "P3" as const,
                          unavailableReason: t("shell.appMenu.needsAssistant"),
                        }
                      : {})}
                  >
                    <AppMark app={app} />
                    <span className="flex-1 truncate">{t(`shell.appMenu.names.${app}`)}</span>
                  </MenuItem>
                ))}
            </MenuSection>
          )}
          {isAdministrator && <MenuDivider />}
          {isAdministrator && (
            <MenuItem appearance="measured" id="manage" textValue={t("shell.appMenu.manage")}>
              <Icons.settings className="size-(--size-menu-icon)" aria-hidden />
              {t("shell.appMenu.manage")}
            </MenuItem>
          )}
        </Menu>
      </MenuTrigger>
      {installing && (
        <InstallDialog app={installing} orgSlug={orgSlug} onClose={() => setInstalling(null)} />
      )}
      {managing && <ManageAppsDialog orgSlug={orgSlug} onClose={() => setManaging(false)} />}
    </>
  );
}

/** Runs a change and closes; what went wrong stays in the window. */
function useChange(onDone: () => void) {
  const t = useUiTranslations();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<ActionState>) => {
    setError(null);
    const result = await work().catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    if (result.status === "error") {
      setError(result.message);
      throw new Error(result.message);
    }
    router.refresh();
    onDone();
  };
  return { error, run };
}

function InstallDialog({
  app,
  orgSlug,
  onClose,
}: {
  app: MenuAppId;
  orgSlug: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const { error, run } = useChange(onClose);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={t("shell.appMenu.install", { name: t(`shell.appMenu.names.${app}`) })}
      message={t(`shell.appMenu.about.${app}`)}
      confirmLabel={t("shell.appMenu.installNow")}
      cancelLabel={t("common.actions.cancel")}
      errorMessage={error}
      onConfirm={() => run(() => installAppAction(orgSlug, app))}
    />
  );
}

function ManageAppsDialog({ orgSlug, onClose }: { orgSlug: string; onClose: () => void }) {
  const t = useUiTranslations();
  const [apps, setApps] = useState<{ id: AppId; by: string }[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [removing, setRemoving] = useState<AppId | null>(null);
  const load = useCallback(() => {
    listInstalledApps(orgSlug).then(setApps, () => setFailed(true));
  }, [orgSlug]);
  useEffect(load, [load]);
  const { error, run } = useChange(load);
  return (
    <ModalOverlay
      isOpen
      isDismissable
      onOpenChange={(open) => !open && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="max-h-full w-full max-w-2xl overflow-auto rounded-lg border border-border bg-surface p-6 shadow-lg outline-none">
        <AriaDialog className="outline-none">
          <div className="mb-4 flex items-center justify-between">
            <Heading slot="title" className="text-xl font-semibold text-text">
              {t("shell.appMenu.manage")}
            </Heading>
            <Button
              variant="icon"
              size="compact"
              aria-label={t("common.actions.close")}
              onPress={onClose}
            >
              <Icons.close aria-hidden className="size-4" />
            </Button>
          </div>
          <table className="w-full text-left text-md text-text">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-2 font-semibold">
                  {t("shell.appMenu.app")}
                </th>
                <th scope="col" className="py-2 font-semibold">
                  {t("shell.appMenu.addedBy")}
                </th>
                <th scope="col">
                  <span className="sr-only">{t("shell.appMenu.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {apps?.map(({ id, by }) => (
                <tr key={id} className="border-b border-border">
                  <th scope="row" className="py-2 font-normal">
                    <span className="flex items-center gap-2">
                      <AppMark app={id} />
                      {t(`shell.appMenu.names.${id}`)}
                    </span>
                  </th>
                  <td className="py-2">{by}</td>
                  <td className="py-2 text-right">
                    <Button
                      variant="ghost"
                      size="compact"
                      aria-label={t("shell.appMenu.removeNamed", {
                        name: t(`shell.appMenu.names.${id}`),
                      })}
                      onPress={() => setRemoving(id)}
                    >
                      {t("shell.appMenu.remove")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {failed ? (
            <p role="alert" className="py-6 text-center text-danger">
              {t("common.error")}
            </p>
          ) : (
            apps?.length === 0 && (
              <p className="py-6 text-center text-text-muted">{t("shell.appMenu.none")}</p>
            )
          )}
          {removing && (
            <ConfirmDialog
              isOpen
              onOpenChange={(open) => !open && setRemoving(null)}
              title={t("shell.appMenu.removeNamed", {
                name: t(`shell.appMenu.names.${removing}`),
              })}
              message={t("shell.appMenu.removeText")}
              confirmLabel={t("shell.appMenu.remove")}
              cancelLabel={t("common.actions.cancel")}
              errorMessage={error}
              onConfirm={() => run(() => removeAppAction(orgSlug, removing))}
            />
          )}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
