"use client";

import { MENU_APPS, type MenuAppId } from "@crm/core/apps/model";
import { usePathname } from "next/navigation";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { hasSettingsFrame } from "@/app/crm/[orgSlug]/settings/frame-route";
import { APP_NAME } from "@/app-info";
import { KeyboardShortcuts } from "@/components/display/keyboard-shortcuts";
import type { CreateInvitationAction } from "@/components/members/invite-member-dialog";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiTranslations } from "@/i18n/client-provider";
import { useShellLabel } from "@/i18n/shell-labels";
import { usePermissions } from "@/lib/access";
import { buildStorageKey, PreferenceProvider } from "@/lib/preferences";
import { CommandWindowTool } from "@/modules/command-window/command-window";
import { FeedsAccessProvider } from "@/modules/feeds/feeds-access";
import { StickyNotesTool } from "@/modules/sticky-notes/sticky-notes";
import { AppMark, AppMenu } from "./app-menu";
import { LiveChatBottomBar } from "./chat-bottom-bar";
import { CreateRecordsMenu } from "./create-records";
import { AccessibilityButton, HelpButton } from "./footer-tools";
import { GlobalSearch } from "./global-search";
import { appNav, isNavLinkAllowed, navLinkIconClassName, shellNav, workspaceAt } from "./nav";
import { Navigation } from "./navigation";
import { NotificationBell } from "./notification-bell";
import { createPageTitleSlot, PageTitleContext, PageTitleSlotContext } from "./page-title";
import { PanelOpeningContext } from "./panel-opening";
import { RailResizeHandle, useRailWidth } from "./rail-resize";
import { RAIL_WIDTH_PREFERENCE } from "./rail-width";
import { RecentItemsButton } from "./recent-items";
import { type RemindersControls, RemindersWindow } from "./reminders-window";
import { SandboxStrip, type SandboxStripProps } from "./sandbox-strip";
import { TaskRailContext } from "./task-rail";
import { type ShellOrganization, type ShellUser, UserMenu } from "./user-menu";
import "@/components/parts.css";

/** Names an icon under the pointer; its own label names it for everything else. */
const Hint = ({ text, children }: { text: string; children: ReactNode }) => (
  <span title={text} className="contents">
    {children}
  </span>
);

interface AppShellProps {
  orgSlug: string;
  organizations: readonly ShellOrganization[];
  user: ShellUser;
  children: ReactNode;
  /** Server action for org member invitations — forwarded to the chat panel. */
  inviteAction?: CreateInvitationAction;
  /** Whether the current user has the invite permission. */
  canInvite?: boolean;
  /** `features.feeds` of the viewer, for the record pages that show them. */
  feedsAccess?: { view: boolean; post: boolean };
  /** Whether the organization has Motivator switched on. */
  motivator?: boolean;
  /** Set inside a sandbox: its strip stands above every page. */
  sandbox?: SandboxStripProps | null;
  /** Whether incentives have anything for the viewer. */
  incentives?: boolean;
  /** Whether commissions of partners have anything for the viewer. */
  partnerCommissions?: boolean;
}

/** A print page has no bar for the title; the page still names the browser tab. */
const ignoreTitle = () => {};

export function AppShell(props: AppShellProps) {
  const pathname = usePathname();
  const [titleSlot] = useState(createPageTitleSlot);
  const reminders = useRef<RemindersControls>(null);
  const panelOpening = useCallback(() => reminders.current?.close(), []);
  const tabRoot = `/crm/${encodeURIComponent(props.orgSlug)}/tab/`;
  if (
    pathname?.startsWith(tabRoot) &&
    /^[^/]+\/[^/]+\/print\/?$/.test(pathname.slice(tabRoot.length))
  ) {
    return (
      <PageTitleContext.Provider value={ignoreTitle}>
        <PageTitleSlotContext.Provider value={titleSlot}>
          <FeedsAccessProvider value={props.feedsAccess ?? { view: true, post: true }}>
            {props.children}
          </FeedsAccessProvider>
        </PageTitleSlotContext.Provider>
      </PageTitleContext.Provider>
    );
  }
  return (
    <PreferenceProvider orgSlug={props.orgSlug} userId={props.user.id}>
      <PanelOpeningContext.Provider value={panelOpening}>
        <Shell key={`${props.orgSlug}:${props.user.id}`} {...props} reminders={reminders} />
      </PanelOpeningContext.Provider>
    </PreferenceProvider>
  );
}

function Shell({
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
  partnerCommissions = false,
  reminders,
}: AppShellProps & { reminders: RefObject<RemindersControls | null> }) {
  const t = useUiTranslations();
  const label = useShellLabel();
  const permissions = usePermissions();
  const pathname = usePathname();
  const isAdministrator = permissions?.profile.kind === "administrator";
  const installed = permissions
    ? MENU_APPS.filter((app) => !(permissions.closedApps ?? []).includes(app))
    : [];
  const shownInApp: Readonly<Record<string, boolean>> = {
    incentives,
    "partner-commissions": partnerCommissions,
  };
  const linksOf = (app: MenuAppId) =>
    appNav[app].links.filter(
      (link) => (shownInApp[link.id] ?? true) && isNavLinkAllowed(link, permissions),
    );
  const apps = installed.flatMap((id) => {
    const [first] = linksOf(id);
    return first ? [{ id, href: first.href(orgSlug) }] : [];
  });
  const at = workspaceAt(orgSlug, pathname);
  // A page of an app that is not installed answers "not found" inside the CRM.
  const workspace = apps.some(({ id }) => id === at) ? at : "crm";
  const navConfig = workspace === "crm" ? shellNav : { links: linksOf(workspace), sections: [] };
  // The command window goes everywhere, whichever workspace is open.
  const everywhere = {
    ...shellNav,
    links: [...shellNav.links, ...apps.flatMap(({ id }) => linksOf(id))],
  };
  const managesMotivator = permissions?.admin.manageMotivator ?? false;
  const isCalendar = pathname === `/crm/${orgSlug}/calendar`;
  const isSettings =
    pathname === `/crm/${orgSlug}/settings` || pathname.startsWith(`/crm/${orgSlug}/settings/`);
  const isSettingsHome =
    pathname === `/crm/${orgSlug}/settings` || pathname === `/crm/${orgSlug}/settings/`;
  const framedSettings = hasSettingsFrame(orgSlug, pathname);
  // No title yet: the screen sets it; until then the interface-language "Loading" shows.
  const [title, setTitle] = useState<string | null>(null);
  const [titleSlot] = useState(createPageTitleSlot);
  const [railVisible, setRailVisible] = useState<boolean | null>(null);
  const [isWide, setWide] = useState(false);
  const [taskActive, setTaskActive] = useState(false);
  const tabRoot = `/crm/${encodeURIComponent(orgSlug)}/tab/`;
  const taskRoute =
    pathname.startsWith(tabRoot) &&
    /^(?:[^/]+\/import|Reports\/[^/]+\/edit)\/?$/.test(pathname.slice(tabRoot.length));
  const task = taskRoute || taskActive;
  // A hidden menu leaves its icons behind where the page has room for them.
  const isFolded =
    !isCalendar && (isWide ? task || railVisible === false : task && railVisible === null);
  const [railMotion, setRailMotion] = useState(false);
  const rail = useRailWidth();
  const mainContent = useRef<HTMLElement>(null);
  const showControl = useRef<HTMLButtonElement>(null);
  const hideControl = useRef<HTMLButtonElement>(null);
  const focusRailToggle = useRef(false);
  const focusPage = useRef(false);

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
    const update = () => {
      setRailMotion(false);
      setRailVisible(media.matches);
      setWide(media.matches);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    if (task) setRailMotion(false);
  }, [task]);
  useLayoutEffect(() => {
    if (focusPage.current) {
      focusPage.current = false;
      mainContent.current?.focus({ preventScroll: true });
    }
    if (!focusRailToggle.current) return;
    focusRailToggle.current = false;
    (railVisible ? hideControl : showControl).current?.focus();
  }, [railVisible]);

  function toggleRail(visible: boolean) {
    focusRailToggle.current = true;
    setRailMotion(isWide && !isCalendar);
    setRailVisible(visible);
  }
  function closePhoneDrawer() {
    if (isWide || !railVisible) return;
    focusPage.current = true;
    setRailVisible(false);
  }

  return (
    <PageTitleContext.Provider value={setTitle}>
      <PageTitleSlotContext.Provider value={titleSlot}>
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
            data-rail-preference={buildStorageKey(
              { orgSlug, userId: user.id },
              RAIL_WIDTH_PREFERENCE,
            )}
            data-rail-motion={(railMotion && !task) || undefined}
            onClickCapture={(event) => {
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.shiftKey
              )
                return;
              const link = event.target instanceof Element && event.target.closest("a[href]");
              if (link && event.currentTarget.contains(link) && !link.getAttribute("target"))
                closePhoneDrawer();
            }}
            onTransitionEnd={(event) => {
              if (event.target === event.currentTarget && event.propertyName === "width") {
                setRailMotion(false);
              }
            }}
            suppressHydrationWarning
            style={rail.style}
            className={`${isSettings ? "hidden" : railVisible === null ? "hidden md:flex" : railVisible || isFolded ? "flex" : "hidden"} absolute top-0 bottom-(--size-utility-strip-height) left-0 z-30 ${isCalendar ? "shell-calendar-rail w-(--size-calendar-rail-width)" : isFolded ? "w-16" : "shell-rail-expanded"} max-w-full shrink-0 flex-col bg-rail-surface md:relative md:inset-auto`}
          >
            {isFolded && (
              <div className="flex h-(--size-topbar-height) w-16 shrink-0 items-center justify-center">
                {task ? (
                  <AppMark app={workspace} large />
                ) : (
                  <TooltipTrigger>
                    <Button
                      ref={showControl}
                      variant="railIcon"
                      size="compact"
                      aria-label={t("shell.showMenu")}
                      aria-controls="navigation-rail"
                      aria-expanded={false}
                      onPress={() => toggleRail(true)}
                      className="shell-rail-show size-(--size-rail-product-selector-height)"
                    >
                      <AppMark app={workspace} large />
                      <Icons.showMenu className="size-(--size-topbar-icon)" aria-hidden />
                    </Button>
                    <Tooltip placement="right">{t("shell.showMenu")}</Tooltip>
                  </TooltipTrigger>
                )}
              </div>
            )}
            <div
              className={`${isCalendar || isFolded ? "hidden" : "flex"} relative h-(--size-topbar-height) shrink-0 items-start gap-2 pl-(--size-rail-header-inset) pr-(--size-rail-inset) pt-(--size-rail-header-top)`}
            >
              <div className="min-w-0 flex-1">
                <AppMenu
                  orgSlug={orgSlug}
                  current={workspace}
                  apps={apps}
                  installed={installed}
                  isAdministrator={isAdministrator}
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
            {isCalendar && (
              <div className="flex h-(--size-topbar-height) shrink-0 items-center justify-center max-md:relative">
                <Link
                  href={`/crm/${orgSlug}`}
                  aria-label={APP_NAME}
                  className="inline-flex size-(--size-rail-product-selector-height) items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <AppMark app={workspace} large />
                </Link>
                <span hidden data-phone-calendar-rail-close>
                  <Button
                    ref={hideControl}
                    variant="railIcon"
                    size="compact"
                    aria-label={t("shell.hideMenu")}
                    aria-controls="navigation-rail"
                    aria-expanded={true}
                    onPress={() => toggleRail(false)}
                  >
                    <Icons.hideMenu className="size-4" aria-hidden />
                  </Button>
                </span>
              </div>
            )}
            {isCalendar ? (
              <nav
                aria-label={t("shell.navigation")}
                className="flex flex-col overflow-y-auto pt-1"
              >
                {navConfig.links
                  .filter((link) => isNavLinkAllowed(link, permissions))
                  .map((link) => (
                    <Link
                      key={link.id}
                      href={link.href(orgSlug)}
                      variant="rail"
                      className="h-16 shrink-0 flex-col justify-center gap-1 px-0! text-center text-xs! whitespace-nowrap"
                    >
                      <link.icon
                        aria-hidden
                        className={navLinkIconClassName(link, { nested: false, active: false })}
                      />
                      <span>{label(link.id, link.label)}</span>
                    </Link>
                  ))}
              </nav>
            ) : (
              <Navigation orgSlug={orgSlug} config={navConfig} folded={isFolded} />
            )}
            {!isCalendar && !isFolded && (
              <RailResizeHandle
                width={rail.width}
                onDraft={rail.setDraft}
                onResize={(width) => {
                  setRailMotion(false);
                  rail.setWidth(width);
                }}
              />
            )}
          </aside>
          <div
            className={`flex min-w-0 flex-1 flex-col ${isCalendar ? "shell-calendar-frame" : ""}`}
          >
            {sandbox && <SandboxStrip {...sandbox} />}
            <header
              data-shell-topbar
              className={`relative flex h-(--size-topbar-height) shrink-0 items-center justify-between gap-2 border-b border-topbar-border bg-topbar-surface px-(--size-topbar-title-inset) ${framedSettings ? "md:ml-(--size-settings-nav-width)" : ""}`}
            >
              <div className="flex min-w-0 items-center gap-2">
                {isSettings && !framedSettings ? (
                  <Link
                    variant="icon"
                    aria-label={isSettingsHome ? t("shell.backCrm") : t("shell.backSetup")}
                    href={isSettingsHome ? `/crm/${orgSlug}` : `/crm/${orgSlug}/settings`}
                    className="size-(--size-topbar-control-pitch) flex shrink-0 items-center justify-center rounded-full hover:bg-surface-hover"
                  >
                    <Icons.arrowLeft className="size-(--size-topbar-icon)" aria-hidden />
                  </Link>
                ) : (
                  !isSettings &&
                  railVisible !== true &&
                  !isFolded && (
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
                <h1
                  className={
                    framedSettings || isCalendar
                      ? "sr-only"
                      : "truncate text-xl font-semibold text-text"
                  }
                >
                  {isCalendar ? t("shell.calendar") : (title ?? t("shell.loading"))}
                </h1>
                <div ref={titleSlot.set} className="flex min-w-0 items-center gap-1 empty:hidden" />
              </div>
              <div
                data-shell-topbar-tools
                className="flex shrink-0 items-center gap-(--size-topbar-control-gap)"
              >
                <GlobalSearch key={`${orgSlug}:${user.id}`} orgSlug={orgSlug} userId={user.id} />
                <Hint text={t("shell.createNew")}>
                  <CreateRecordsMenu orgSlug={orgSlug} />
                </Hint>
                <Hint text={t("shell.assistant")}>
                  <Button
                    variant="icon"
                    size="compact"
                    aria-label={t("shell.assistant")}
                    laterModule="P3"
                    className="size-(--size-topbar-control-pitch)"
                  >
                    <Icons.sparkles className="size-(--size-topbar-icon)" aria-hidden />
                  </Button>
                </Hint>
                <Hint text={t("shell.notifications")}>
                  <NotificationBell orgSlug={orgSlug} />
                </Hint>
                <Hint text={t("shell.calendar")}>
                  <Link
                    variant="icon"
                    aria-label={t("shell.calendar")}
                    href={`/crm/${orgSlug}/calendar`}
                    className="size-(--size-topbar-control-pitch)"
                  >
                    <Icons.calendar className="size-(--size-topbar-icon)" aria-hidden />
                  </Link>
                </Hint>
                <Hint text={t("shell.extensions")}>
                  <Button
                    variant="icon"
                    size="compact"
                    aria-label={t("shell.extensions")}
                    laterModule="P3"
                    className="size-(--size-topbar-control-pitch)"
                  >
                    <Icons.store className="size-(--size-topbar-icon)" aria-hidden />
                  </Button>
                </Hint>
                <Hint text={t("shell.settings")}>
                  <Link
                    variant="icon"
                    aria-label={t("shell.settings")}
                    href={`/crm/${orgSlug}/settings`}
                    className={`size-(--size-topbar-control-pitch) ${isSettings ? "rounded-md bg-surface-hover font-semibold text-text" : ""}`}
                  >
                    <Icons.settings className="size-(--size-topbar-icon)" aria-hidden />
                  </Link>
                </Hint>
                <Hint text={t("shell.userMenu")}>
                  <UserMenu user={user} orgSlug={orgSlug} organizations={organizations} />
                </Hint>
                <Hint text={t("shell.applications")}>
                  <Button
                    variant="icon"
                    size="compact"
                    aria-label={t("shell.applications")}
                    laterModule="P3"
                    className="size-(--size-topbar-control-pitch)"
                  >
                    <Icons.applications className="size-(--size-topbar-icon)" aria-hidden />
                  </Button>
                </Hint>
              </div>
            </header>
            <main
              ref={mainContent}
              id="main-content"
              tabIndex={-1}
              className={`relative min-h-0 flex-1 overflow-auto outline-none ${isSettings ? "bg-bg" : "bg-surface"}`}
            >
              <TaskRailContext.Provider value={setTaskActive}>
                <FeedsAccessProvider value={feedsAccess}>{children}</FeedsAccessProvider>
              </TaskRailContext.Provider>
            </main>
          </div>
          <footer
            role="contentinfo"
            aria-label={t("shell.utilities")}
            data-page-chrome=""
            className="shell-utilities fixed inset-x-0 bottom-0 z-40 flex h-(--size-utility-strip-height) items-center justify-between bg-surface text-text-muted"
            data-shell-utilities
          >
            <div className="shell-utility-chat flex h-full items-center">
              <LiveChatBottomBar
                orgSlug={orgSlug}
                user={{ id: user.id, name: user.name, initials }}
                inviteAction={inviteAction}
                canInvite={canInvite}
              />
              <div id="mail-compose-utility-slot" className="flex h-full min-w-0 items-center" />
            </div>
            <div className="shell-utility-tools flex h-full items-center">
              <Hint text={t("commands.title")}>
                <CommandWindowTool
                  key={`commands:${orgSlug}`}
                  orgSlug={orgSlug}
                  userId={user.id}
                  config={everywhere}
                  onReminders={() => reminders.current?.open()}
                />
              </Hint>
              <Hint text={t("shell.announcements")}>
                <Button
                  variant="icon"
                  size="compact"
                  laterModule="P3"
                  unavailableReason={t("shell.announcementsUnavailable")}
                  aria-label={t("shell.announcements")}
                >
                  <Icons.megaphone aria-hidden className="size-4" />
                </Button>
              </Hint>
              {(motivator || managesMotivator) && (
                <Hint text={t("shell.motivator")}>
                  <Link
                    variant="icon"
                    aria-label={t("shell.motivator")}
                    href={`/crm/${orgSlug}/${motivator ? "" : "settings/"}motivator`}
                  >
                    <Icons.target aria-hidden className="size-4" />
                  </Link>
                </Hint>
              )}
              <Hint text={t("stickyNotes.title")}>
                <StickyNotesTool key={orgSlug} orgSlug={orgSlug} />
              </Hint>
              <RemindersWindow ref={reminders} orgSlug={orgSlug} userId={user.id} />
              <Hint text={t("shell.recentItems")}>
                <RecentItemsButton orgSlug={orgSlug} />
              </Hint>
              <Hint text={t("shell.accessibility")}>
                <AccessibilityButton orgSlug={orgSlug} />
              </Hint>
              <HelpButton />
            </div>
          </footer>
          <KeyboardShortcuts orgSlug={orgSlug} />
        </div>
      </PageTitleSlotContext.Provider>
    </PageTitleContext.Provider>
  );
}
