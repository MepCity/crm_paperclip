"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Translate } from "@/components/auth/validation";
import { LookSection } from "@/components/display/look-section";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuSection, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { type AuthResult, signOut } from "@/lib/auth-client";

export interface ShellUser {
  id: string;
  name: string;
  email: string;
}

export function UserMenu({
  user,
  orgSlug,
  onSignOut = signOut,
}: {
  user: ShellUser;
  /** Where the links to the person's own settings lead; without it there are none. */
  orgSlug?: string;
  onSignOut?: (t: Translate) => Promise<AuthResult>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const initials =
    user.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "?";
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
      <MenuTrigger>
        <Button
          variant="avatar"
          size="avatar"
          aria-label={t("shell.userMenu")}
          isPending={pending}
          className="size-(--size-topbar-avatar) shrink-0"
        >
          {initials}
        </Button>
        <Menu
          appearance="measured"
          tall
          widthPx={300}
          aria-label={t("shell.userActions")}
          header={
            <>
              <p className="font-semibold break-words">{user.name}</p>
              <p className="text-sm text-text-muted break-all">{user.email}</p>
            </>
          }
        >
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
        </Menu>
      </MenuTrigger>
      {error && (
        <div className="absolute right-4 top-(--size-topbar-height) z-20 max-w-full p-4">
          <Alert variant="danger">{error}</Alert>
        </div>
      )}
    </>
  );
}
