"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { CreateInvitationAction } from "@/components/members/invite-member-dialog";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access";
import { PreferenceProvider } from "@/lib/preferences";
import { CommandWindowTool } from "@/modules/command-window/command-window";
import { FeedsAccessProvider } from "@/modules/feeds/feeds-access";
import { StickyNotesTool } from "@/modules/sticky-notes/sticky-notes";
import { LiveChatBottomBar } from "./chat-bottom-bar";
import { CreateRecordsMenu } from "./create-records";
import { AccessibilityApplier, AccessibilityButton, HelpButton } from "./footer-tools";
import { GlobalSearch } from "./global-search";
import { navLinkIconClassName, navWithoutLink, shellNav } from "./nav";
import { Navigation } from "./navigation";
import { NotificationBell } from "./notification-bell";
import { OrganizationSwitcher, type ShellOrganization } from "./organization-switcher";
import { PageTitleContext } from "./page-title";
import { RecentItemsButton } from "./recent-items";
import { RemindersWindow } from "./reminders-window";
import { SandboxStrip, type SandboxStripProps } from "./sandbox-strip";
import { type ShellUser, UserMenu } from "./user-menu";

export function AppShell({
  orgSlug,
  organizations,
  user,
  children,
  inviteAction,
  canInvite = false,
  feedsAccess = { view: true, post: true },
  motivator = false,
  sandbox = null,
  incentives = false,
}: {
  orgSlug: string;
  organizations: readonly ShellOrganization[];
  user: ShellUser;
  children: ReactNode;
  /** Server action for org member invitations — forwarded to the chat panel. */
  inviteAction?: CreateInvitationAction;
  /** Whether the current user has the invite permission. */
  canInvite?: boolean;
  /** `features.feeds` of the viewer; without `view` the Feeds entry is hidden. */
  feedsAccess?: { view: boolean; post: boolean };
  /** Whether the organization has Motivator switched on. */
  motivator?: boolean;
  /** Set inside a sandbox: its strip stands above every page. */
  sandbox?: SandboxStripProps | null;
  /** Whether incentives have anything for the viewer. */
  incentives?: boolean;
}) {
  const withFeeds = feedsAccess.view ? shellNav : navWithoutLink(shellNav, "feeds");
  const withMotivator = motivator ? withFeeds : navWithoutLink(withFeeds, "motivator");
  const navConfig = incentives ? withMotivator : navWithoutLink(withMotivator, "incentives");
  const t = useUiTranslations();
  const permissions = usePermissions();
  const pathname = usePathname();
  const isCalendar = pathname === `/crm/${orgSlug}/calendar`;
  const isSettings =
    pathname === `/crm/${orgSlug}/settings` || pathname.startsWith(`/crm/${orgSlug}/settings/`);
  const isSettingsHome =
    pathname === `/crm/${orgSlug}/settings` || pathname === `/crm/${orgSlug}/settings/`;
  // No title yet: the screen sets it; until then the interface-language "Loading" shows.
  const [title, setTitle] = useState<string | null>(null);
  const [railVisible, setRailVisible] = useState<boolean | null>(null);
  const [remindersRequest, setRemindersRequest] = useState(0);
  const mainContent = useRef<HTMLElement>(null);
  const showControl = useRef<HTMLButtonElement>(null);
  const hideControl = useRef<HTMLButtonElement>(null);

  // Compute initials for the chat panel header avatar
  const initials =
    user.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "?";
  useEffect(() => {
    const media = window.matchMedia("(min-width: 48rem)");
    const update = () => setRailVisible(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  function toggleRail(visible: boolean) {
    setRailVisible(visible);
    requestAnimationFrame(() => (visible ? hideControl : showControl).current?.focus());
  }
  return (
    <PageTitleContext.Provider value={setTitle}>
      {/* The shell owns the viewport: only regions inside it scroll, never the document.
          `clip` (unlike `hidden`) also stops focus from scrolling the shell away. */}
      <div className="relative flex h-dvh overflow-clip bg-surface pb-(--size-utility-strip-height)">
        <Link
          href="#main-content"
          onClick={(event) => {
            event.preventDefault();
            mainContent.current?.focus();
          }}
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:p-3 focus:text-text"
        >
          {t("shell.skip")}
        </Link>
        <aside
          aria-label={t("shell.rail")}
          id="navigation-rail"
          className={`${isSettings ? "hidden" : railVisible === null ? "hidden md:flex" : railVisible ? "flex" : "hidden"} absolute inset-y-0 bottom-(--size-utility-strip-height) left-0 z-30 ${isCalendar ? "w-20" : "w-(--size-rail-width)"} max-w-full shrink-0 flex-col bg-rail-surface md:static`}
        >
          <div
            className={`${isCalendar ? "hidden" : "flex"} relative h-(--size-topbar-height) shrink-0 items-start gap-2 pl-(--size-rail-header-inset) pr-(--size-rail-inset) pt-(--size-rail-header-top)`}
          >
            <div className="min-w-0 flex-1">
              <OrganizationSwitcher
                organizations={organizations}
                currentSlug={orgSlug}
                hasAbm={permissions?.features.abm?.view || permissions?.admin.manageAbm}
              />
            </div>
            <Button
              ref={hideControl}
              variant="railIcon"
              size="compact"
              aria-label={t("shell.hideMenu")}
              aria-controls="navigation-rail"
              aria-expanded={true}
              onPress={() => toggleRail(false)}
              className="size-(--size-rail-product-selector-height) shrink-0"
            >
              <Icons.hideMenu className="size-(--size-topbar-icon)" aria-hidden />
            </Button>
          </div>
          {isCalendar ? (
            <nav aria-label={t("shell.navigation")} className="flex flex-col gap-3 py-4">
              {navConfig.links.map((link) => (
                <Link
                  key={link.id}
                  href={link.href(orgSlug)}
                  variant="rail"
                  className="h-20 flex-col justify-center gap-2 px-1 text-xs"
                >
                  <link.icon
                    aria-hidden
                    className={navLinkIconClassName(link, { nested: false, active: false })}
                  />
                  <span>
                    {t(
                      link.id === "home"
                        ? "shell.home"
                        : link.id === "workqueue"
                          ? "shell.workqueue"
                          : link.id === "reports"
                            ? "shell.reports"
                            : link.id === "motivator"
                              ? "shell.motivator"
                              : link.id === "incentives"
                                ? "shell.incentives"
                                : "shell.analytics",
                    )}
                  </span>
                </Link>
              ))}
            </nav>
          ) : (
            <Navigation orgSlug={orgSlug} config={navConfig} />
          )}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {sandbox && <SandboxStrip {...sandbox} />}
          <header className="relative flex h-(--size-topbar-height) shrink-0 items-center justify-between gap-2 border-b border-topbar-border bg-topbar-surface px-(--size-topbar-title-inset)">
            <div className="flex min-w-0 items-center gap-2">
              {isSettings ? (
                <Link
                  variant="icon"
                  aria-label={isSettingsHome ? t("shell.backCrm") : t("shell.backSetup")}
                  href={isSettingsHome ? `/crm/${orgSlug}` : `/crm/${orgSlug}/settings`}
                  className="size-(--size-topbar-control-pitch) flex shrink-0 items-center justify-center rounded-full hover:bg-surface-hover"
                >
                  <Icons.arrowLeft className="size-(--size-topbar-icon)" aria-hidden />
                </Link>
              ) : (
                railVisible !== true && (
                  <Button
                    ref={showControl}
                    variant="icon"
                    size="compact"
                    aria-label={t("shell.showMenu")}
                    aria-controls="navigation-rail"
                    aria-expanded={false}
                    onPress={() => toggleRail(true)}
                    className={`${railVisible === null ? "md:hidden" : ""} size-(--size-topbar-avatar) shrink-0`}
                  >
                    <Icons.showMenu className="size-(--size-topbar-icon)" aria-hidden />
                  </Button>
                )
              )}
              <h1 className="truncate text-xl font-semibold text-text">
                {title ?? t("shell.loading")}
              </h1>
            </div>
            <div className="flex shrink-0 items-center gap-(--size-topbar-control-gap)">
              <GlobalSearch key={`${orgSlug}:${user.id}`} orgSlug={orgSlug} userId={user.id} />
              <CreateRecordsMenu orgSlug={orgSlug} />
              <Button
                variant="icon"
                size="compact"
                aria-label={t("shell.assistant")}
                laterModule="P3"
                className="size-(--size-topbar-control-pitch)"
              >
                <Icons.sparkles className="size-(--size-topbar-icon)" aria-hidden />
              </Button>
              <NotificationBell orgSlug={orgSlug} />
              <Link
                variant="icon"
                aria-label={t("shell.calendar")}
                href={`/crm/${orgSlug}/calendar`}
                className="size-(--size-topbar-control-pitch)"
              >
                <Icons.calendar className="size-(--size-topbar-icon)" aria-hidden />
              </Link>
              <Button
                variant="icon"
                size="compact"
                aria-label={t("shell.extensions")}
                laterModule="P3"
                className="size-(--size-topbar-control-pitch)"
              >
                <Icons.store className="size-(--size-topbar-icon)" aria-hidden />
              </Button>
              <Link
                variant="icon"
                aria-label={t("shell.settings")}
                href={`/crm/${orgSlug}/settings`}
                className={`size-(--size-topbar-control-pitch) ${isSettings ? "rounded-md bg-surface-hover font-semibold text-text" : ""}`}
              >
                <Icons.settings className="size-(--size-topbar-icon)" aria-hidden />
              </Link>
              <UserMenu user={user} />
              <Button
                variant="icon"
                size="compact"
                aria-label={t("shell.applications")}
                laterModule="P3"
                className="size-(--size-topbar-control-pitch)"
              >
                <Icons.applications className="size-(--size-topbar-icon)" aria-hidden />
              </Button>
            </div>
          </header>
          <main
            ref={mainContent}
            id="main-content"
            tabIndex={-1}
            className={`relative min-h-0 flex-1 overflow-auto outline-none ${isSettings ? "bg-bg" : "bg-surface"}`}
          >
            <PreferenceProvider orgSlug={orgSlug} userId={user.id}>
              <FeedsAccessProvider value={feedsAccess}>{children}</FeedsAccessProvider>
            </PreferenceProvider>
          </main>
        </div>
        <footer
          role="contentinfo"
          aria-label={t("shell.utilities")}
          className="fixed inset-x-0 bottom-0 z-40 flex h-(--size-utility-strip-height) items-center justify-between border-t border-border bg-surface px-3 text-text-muted shadow-sm"
          data-shell-utilities
        >
          <div className="flex h-full items-center gap-6">
            <LiveChatBottomBar
              orgSlug={orgSlug}
              user={{ id: user.id, name: user.name, initials }}
              inviteAction={inviteAction}
              canInvite={canInvite}
            />
          </div>
          <div className="flex h-full items-center gap-3">
            <CommandWindowTool
              key={`commands:${orgSlug}`}
              orgSlug={orgSlug}
              userId={user.id}
              config={navConfig}
              onReminders={() => setRemindersRequest((count) => count + 1)}
            />
            <Button
              variant="icon"
              size="compact"
              laterModule="P3"
              unavailableReason={t("shell.announcementsUnavailable")}
              aria-label={t("shell.announcements")}
            >
              <Icons.megaphone aria-hidden className="size-4" />
            </Button>
            <Button
              variant="icon"
              size="compact"
              aria-label={t("shell.reminders")}
              onPress={() => setRemindersRequest((count) => count + 1)}
            >
              <Icons.clock aria-hidden className="size-4" />
            </Button>
            <StickyNotesTool key={orgSlug} orgSlug={orgSlug} />
            <RecentItemsButton orgSlug={orgSlug} />
            <PreferenceProvider orgSlug={orgSlug} userId={user.id}>
              <AccessibilityApplier />
              <AccessibilityButton />
              <HelpButton />
            </PreferenceProvider>
          </div>
        </footer>
        <RemindersWindow orgSlug={orgSlug} openRequest={remindersRequest} />
      </div>
    </PageTitleContext.Provider>
  );
}
