"use client";

import {
  Building2,
  Database,
  History,
  MessagesSquare,
  Settings,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { useShellLabel } from "@/i18n/shell-labels";
import { usePermissions } from "@/lib/access";
import { usePreference } from "@/lib/preferences";
import { isNavLinkActive, isNavLinkAllowed, type NavLink, settingsNavFor } from "./nav";

const itemClasses = "inline-flex rounded-md px-3 py-2 text-md";
const GROUP_ICONS: Readonly<Record<string, typeof Building2>> = {
  General: Building2,
  Channels: MessagesSquare,
  "Data Administration": Database,
  Customization: Settings,
  Automation: Workflow,
  "Process Management": Workflow,
  "Users and Control": ShieldCheck,
};
const FREQUENT = "frequentlyUsed";
const FREQUENT_LIMIT = 3;

/** Preference strings hold small JSON values; anything unreadable counts as nothing stored. */
function stored<T>(raw: string, fallback: T): T {
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export function SettingsNavigation({
  orgSlug,
  canManageAccess = true,
}: {
  orgSlug: string;
  canManageAccess?: boolean;
}) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const label = useShellLabel();
  const pathname = usePathname();
  const permissions = usePermissions();
  const navRef = useRef<HTMLElement>(null);
  const activeLinkRef = useRef<HTMLAnchorElement>(null);

  // Keep the active link visible by scrolling only the side menu itself;
  // scrollIntoView would also scroll the page content (MEP-1499 review).
  useEffect(() => {
    const nav = navRef.current;
    const link = activeLinkRef.current;
    if (!pathname || !nav || !link || nav.scrollHeight <= nav.clientHeight) return;
    nav.scrollTop = link.offsetTop - nav.clientHeight / 2 + link.offsetHeight / 2;
  }, [pathname]);

  const visibleLinks = settingsNavFor(canManageAccess).filter((link) =>
    isNavLinkAllowed(link, permissions),
  );
  const [search, setSearch] = useState("");
  const [visitsRaw, setVisits] = usePreference("settings.navigation.visits", "{}");
  const [collapsedRaw, setCollapsed] = usePreference("settings.navigation.collapsed", "[]");
  const visits = stored<Record<string, number>>(visitsRaw, {});
  const collapsed = stored<string[]>(collapsedRaw, []);
  const activeId = visibleLinks.find((link) => isNavLinkActive(link, orgSlug, pathname))?.id;

  // Count each page opened from this device; the most opened ones head the menu. A hydrating
  // render still carries the empty default, so the stored counts are read a tick later.
  const latestVisits = useRef(visitsRaw);
  latestVisits.current = visitsRaw;
  useEffect(() => {
    if (!activeId || !pathname) return;
    const timer = setTimeout(() => {
      const counts = stored<Record<string, number>>(latestVisits.current, {});
      setVisits(JSON.stringify({ ...counts, [activeId]: (counts[activeId] ?? 0) + 1 }));
    });
    return () => clearTimeout(timer);
  }, [activeId, pathname, setVisits]);

  const query = search.trim().toLocaleLowerCase();
  const matching = visibleLinks.filter((link) =>
    label(link.id, link.label).toLocaleLowerCase().includes(query),
  );
  const frequent = query
    ? []
    : visibleLinks
        .filter((link) => (visits[link.id] ?? 0) > 0)
        .sort((a, b) => (visits[b.id] ?? 0) - (visits[a.id] ?? 0))
        .slice(0, FREQUENT_LIMIT);
  const groups = [...new Set(matching.map((link) => link.group ?? ""))];

  const renderLink = (link: NavLink, inFrequent = false) => {
    const active = !inFrequent && isNavLinkActive(link, orgSlug, pathname);
    return (
      <Link
        key={link.id}
        ref={active ? activeLinkRef : undefined}
        href={link.href(orgSlug)}
        aria-current={active ? "page" : undefined}
        className={
          active
            ? `${itemClasses} bg-primary-subtle font-semibold text-primary-hover`
            : `${itemClasses} text-text-muted data-hovered:bg-surface-hover`
        }
      >
        {label(link.id, link.label)}
      </Link>
    );
  };
  const renderGroup = (key: string, title: string, Icon: typeof Building2, links: NavLink[]) => {
    // A search shows its matches whatever is collapsed.
    const open = Boolean(query) || !collapsed.includes(key);
    return (
      <div key={key} className="flex flex-col gap-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() =>
            setCollapsed(
              JSON.stringify(
                open ? [...collapsed, key] : collapsed.filter((other) => other !== key),
              ),
            )
          }
          className="mt-3 flex items-center gap-2 rounded-md px-3 pb-1 text-left text-sm font-semibold text-text-muted"
        >
          <Icon className="size-5" aria-hidden="true" />
          <span className="flex-1">{title}</span>
          <Icons.chevronDown aria-hidden className={`size-3 ${open ? "rotate-180" : ""}`} />
        </button>
        {open ? links.map((link) => renderLink(link, key === FREQUENT)) : null}
      </div>
    );
  };

  return (
    <nav
      ref={navRef}
      aria-label={t("shell.settingsNavigation")}
      className="relative flex shrink-0 flex-col gap-1 max-h-[calc(100vh-theme(spacing.utility-strip-height)-5rem)] overflow-y-auto pr-2"
    >
      <Link
        href={`/crm/${orgSlug}/settings`}
        className="mb-2 inline-flex items-center gap-2 rounded-md px-3 py-2 text-md font-semibold text-text-muted hover:bg-surface-hover hover:text-text"
      >
        <Icons.arrowLeft className="size-4 shrink-0" aria-hidden />
        <span>{t("shell.setupHome")}</span>
      </Link>
      <input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        aria-label={t("shell.settingsSearch")}
        placeholder={t("shell.settingsSearch")}
        className="w-52 rounded-md border border-border bg-surface px-3 py-1.5 text-md focus:border-primary focus:outline-hidden"
      />
      {frequent.length > 0
        ? renderGroup(FREQUENT, t("shell.frequentlyUsed"), History, frequent)
        : null}
      {groups.map((group) =>
        renderGroup(
          group,
          label(group, copy(group)),
          GROUP_ICONS[group] ?? Settings,
          matching.filter((link) => (link.group ?? "") === group),
        ),
      )}
      {matching.length === 0 ? (
        <p className="px-3 py-2 text-sm text-text-muted">{t("shell.settingsNoMatch")}</p>
      ) : null}
    </nav>
  );
}
