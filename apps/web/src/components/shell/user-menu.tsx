"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { Menu as AriaMenu, Dialog, Modal, ModalOverlay } from "react-aria-components";
import type { Translate } from "@/components/auth/validation";
import { LookSection } from "@/components/display/look-section";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import {
  MenuDivider,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Submenu,
  SubmenuTrigger,
} from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { type AuthResult, signOut } from "@/lib/auth-client";
import { renderShellPanel, usePanelOpening, usePanelReturnFocus } from "./panel-opening";

export interface ShellUser {
  id: string;
  name: string;
  email: string;
}

export interface ShellOrganization {
  name: string;
  slug: string;
}

const initialsOf = (name: string): string =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "?";

export function UserMenu({
  user,
  orgSlug,
  organizations = [],
  onSignOut = signOut,
}: {
  user: ShellUser;
  /** Where the links to the person's own settings lead; without it there are none. */
  orgSlug?: string;
  /** The organizations and sandboxes the person can change to. */
  organizations?: readonly ShellOrganization[];
  onSignOut?: (t: Translate) => Promise<AuthResult>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const panelOpening = usePanelOpening();
  const [open, setOpen] = useState(false);
  const trigger = usePanelReturnFocus(open);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const organization = organizations.find(({ slug }) => slug === orgSlug);
  async function logout() {
    setPending(true);
    setError(undefined);
    try {
      const result = await onSignOut(t);
      if (result.ok) {
        router.replace("/sign-in");
        router.refresh();
      } else setError(result.message || t("shell.signOutError"));
    } catch {
      setError(t("shell.signOutError"));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <MenuTrigger
        isOpen={open}
        onOpenChange={(next) => {
          if (next) panelOpening();
          setOpen(next);
        }}
      >
        <Button
          ref={trigger}
          variant="avatar"
          size="avatar"
          aria-label={t("shell.userMenu")}
          isPending={pending}
          className="size-(--size-topbar-avatar) shrink-0"
        >
          {initialsOf(user.name)}
        </Button>
        <ProfilePanel user={user}>
          {organization ? (
            <MenuSection aria-label={t("shell.organizations")}>
              <SubmenuTrigger>
                <MenuItem
                  appearance="measured"
                  id="organization"
                  textValue={t("shell.organizationNamed", { name: organization.name })}
                  aria-label={t("shell.organizationNamed", { name: organization.name })}
                >
                  <Icons.building className="size-(--size-menu-icon) shrink-0" aria-hidden />
                  <span className="flex-1 truncate">{organization.name}</span>
                  <Icons.chevronDown className="size-(--size-menu-icon) shrink-0" aria-hidden />
                </MenuItem>
                <Submenu
                  ariaLabel={t("shell.organizations")}
                  placement="left top"
                  onAction={(key) =>
                    router.push(
                      key === ":manage"
                        ? `/crm/${orgSlug}/settings/company-details`
                        : `/crm/${String(key)}`,
                    )
                  }
                >
                  <MenuSection
                    aria-label={t("shell.organizations")}
                    selectionMode="single"
                    selectedKeys={[organization.slug]}
                  >
                    {organizations.map(({ name, slug }) => (
                      <MenuItem appearance="measured" id={slug} key={slug} textValue={name}>
                        {({ isSelected }) => (
                          <>
                            <Icons.check
                              className={`size-(--size-menu-icon) shrink-0 ${isSelected ? "" : "invisible"}`}
                              aria-hidden
                            />
                            <span
                              aria-hidden
                              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-hover text-xs font-semibold"
                            >
                              {initialsOf(name)}
                            </span>
                            <span className="flex min-w-0 flex-col py-1">
                              <span className="truncate">{name}</span>
                              <span className="text-xs text-text-muted">
                                {t("shell.organizationId", { id: slug })}
                              </span>
                            </span>
                          </>
                        )}
                      </MenuItem>
                    ))}
                  </MenuSection>
                  <MenuDivider />
                  <MenuItem appearance="measured" id=":manage">
                    {t("shell.manageOrganization")}
                  </MenuItem>
                </Submenu>
              </SubmenuTrigger>
            </MenuSection>
          ) : null}
          <LookSection setting="mode" />
          <LookSection setting="menu" />
          <LookSection setting="color" />
          <MenuSection
            aria-label={t("display.panel.personal")}
            className="border-t border-border pt-1"
          >
            {orgSlug ? (
              <MenuItem
                appearance="measured"
                id="personal-settings"
                href={`/crm/${orgSlug}/settings/personal-settings`}
              >
                <Icons.settings className="size-(--size-menu-icon)" aria-hidden />
                {t("display.panel.personal")}
              </MenuItem>
            ) : null}
            {orgSlug ? (
              <MenuItem
                appearance="measured"
                id="accessibility"
                href={`/crm/${orgSlug}/settings/accessibility`}
              >
                <Icons.accessibility className="size-(--size-menu-icon)" aria-hidden />
                {t("display.page.title")}
              </MenuItem>
            ) : null}
            <MenuItem appearance="measured" id="security" href="/account/security">
              <Icons.lock className="size-(--size-menu-icon)" aria-hidden />
              {t("display.panel.security")}
            </MenuItem>
            <MenuItem
              appearance="measured"
              id="sign-out"
              onAction={() => void logout()}
              textValue={t("shell.signOut")}
              isDisabled={pending}
            >
              <Icons.signOut className="size-(--size-menu-icon)" aria-hidden />
              {t("shell.signOut")}
            </MenuItem>
          </MenuSection>
        </ProfilePanel>
      </MenuTrigger>
      {error && (
        <div className="absolute right-4 top-(--size-topbar-height) z-20 max-w-full p-4">
          <Alert variant="danger">{error}</Alert>
        </div>
      )}
    </>
  );
}

function ProfilePanel({ user, children }: { user: ShellUser; children: ReactNode }) {
  const t = useUiTranslations();
  return (
    <ModalOverlay
      render={renderShellPanel}
      isDismissable
      className="shell-profile-overlay fixed inset-0 z-50 flex justify-end"
    >
      <Modal className="shell-profile-panel relative shadow-lg outline-none">
        <Dialog aria-label={t("shell.userMenu")} className="h-full outline-none">
          {({ close }) => (
            <>
              <Button
                variant="icon"
                size="compact"
                aria-label={t("common.actions.close")}
                className="shell-profile-close"
                onPress={close}
              >
                <Icons.close aria-hidden className="size-4" />
              </Button>
              <div className="h-full overflow-auto">
                <div className="border-b border-border p-3 text-md text-text">
                  <p className="font-semibold break-words">{user.name}</p>
                  <p className="text-sm text-text-muted break-all">{user.email}</p>
                </div>
                <AriaMenu
                  aria-label={t("shell.userActions")}
                  className="p-(--size-menu-inset) outline-none"
                >
                  {children}
                </AriaMenu>
              </div>
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
