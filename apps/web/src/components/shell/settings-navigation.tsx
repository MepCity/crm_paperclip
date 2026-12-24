"use client";

import { foldCase } from "@crm/core/text";
import { History } from "lucide-react";
import { usePathname } from "next/navigation";
import { type ComponentType, type SVGProps, useEffect, useRef, useState } from "react";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access/permissions";
import { usePreference } from "@/lib/preferences";
import { openCategories, type SetupLinkItem, setupCategories } from "@/modules/setup/setup-data";
import { useClosedReason } from "@/modules/setup/use-closed-reason";
import { isNavLinkActive, settingsNav } from "./nav";

const itemClasses = "inline-flex rounded-md px-3 py-2 text-md";
const FREQUENT = "frequentlyUsed";
const FREQUENT_LIMIT = 5;

/** One page of the settings: an entry of the list or a tab of it. */
interface Page {
  path: string;
  href: (orgSlug: string) => string;
  name: MessageKey;
  parent: MessageKey;
  item: SetupLinkItem;
}

const root = (orgSlug: string) => `/crm/${orgSlug}/settings/`;
const itemName = (id: string) => `setup.items.${id}` as MessageKey;

function pagesOf(item: SetupLinkItem): Page[] {
  const parent = itemName(item.id);
  const href = item.href ?? ((slug: string) => `${root(slug)}${item.id}`);
  // An entry can live outside the settings; it is counted by its whole address then.
  const address = href("");
  const own = address.startsWith(root("")) ? address.slice(root("").length) : address;
  return item.pages
    ? item.pages.map(({ id, path }) => ({
        path,
        href: (slug) => `${root(slug)}${path}`,
        name: `setup.pages.${id}` as MessageKey,
        parent,
        item,
      }))
    : [{ path: own, href, name: parent, parent, item }];
}

const allPages = setupCategories.flatMap(({ items }) => items.flatMap(pagesOf));

/** The page an address shows: the exact one, else the closest one above it. */
function pageAt(orgSlug: string, pathname: string, search: string): Page | undefined {
  const at = pathname.slice(root(orgSlug).length);
  const exact = allPages.find(({ path }) => path === `${at}${search}`);
  if (exact) return exact;
  return allPages
    .filter(({ path }) => {
      const start = path.split("?")[0];
      return at === start || at.startsWith(`${start}/`);
    })
    .reduce<Page | undefined>(
      (best, page) => (!best || page.path.length > best.path.length ? page : best),
      undefined,
    );
}

/** Preference strings hold small JSON values; anything unreadable counts as nothing stored. */
function stored<T>(raw: string, fallback: T): T {
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Both languages find a page, whichever the interface shows. */
const texts = [translator("en"), translator("tr")];

/** The settings home as a side menu: the same groups, names, order and entries. */
export function SettingsNavigation({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const closedReason = useClosedReason();
  const categories = openCategories(setupCategories, usePermissions());
  const pathname = usePathname();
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

  const [search, setSearch] = useState("");
  const [visitsRaw, setVisits] = usePreference("settings.navigation.visits", "{}");
  const [collapsedRaw, setCollapsed] = usePreference("settings.navigation.collapsed", "[]");
  const visits = stored<Record<string, number>>(visitsRaw, {});
  const collapsed = stored<string[]>(collapsedRaw, []);
  const activeId = settingsNav.find((link) => isNavLinkActive(link, orgSlug, pathname))?.id;

  // Count each page opened from this device; the most opened ones head the menu. A hydrating
  // render still carries the empty default, so the stored counts are read a tick later.
  const latestVisits = useRef(visitsRaw);
  latestVisits.current = visitsRaw;
  useEffect(() => {
    if (!pathname) return;
    const timer = setTimeout(() => {
      const path = pageAt(orgSlug, pathname, window.location.search)?.path;
      if (!path) return;
      const counts = stored<Record<string, number>>(latestVisits.current, {});
      setVisits(JSON.stringify({ ...counts, [path]: (counts[path] ?? 0) + 1 }));
    });
    return () => clearTimeout(timer);
  }, [orgSlug, pathname, setVisits]);

  const currentPath = pageAt(orgSlug, pathname ?? "", "")?.path;

  const query = foldCase(search.trim());
  const found = (page: Page) =>
    [page.name, page.parent].some((key) =>
      [t(key), ...texts.map((text) => text(key))].some((name) => foldCase(name).includes(query)),
    );
  const frequent = categories
    .flatMap(({ items }) => items.flatMap(pagesOf))
    .filter((page) => (visits[page.path] ?? 0) > 0 && !closedReason(page.item))
    .sort((a, b) => (visits[b.path] ?? 0) - (visits[a.path] ?? 0))
    .slice(0, FREQUENT_LIMIT);

  const renderEntry = (item: SetupLinkItem) => {
    const reason = closedReason(item);
    const name = t(itemName(item.id));
    if (!item.href || reason) {
      return (
        <span
          key={item.id}
          title={reason ?? undefined}
          className={`${itemClasses} cursor-default text-text-muted`}
        >
          {name}
          <span className="sr-only"> ({reason})</span>
        </span>
      );
    }
    const active = item.id === activeId;
    return (
      <Link
        key={item.id}
        ref={active ? activeLinkRef : undefined}
        href={item.href(orgSlug)}
        aria-current={active ? "page" : undefined}
        className={
          active
            ? `${itemClasses} bg-primary-subtle font-semibold text-primary-hover`
            : `${itemClasses} text-text-muted data-hovered:bg-surface-hover`
        }
      >
        {name}
      </Link>
    );
  };
  const renderPage = (page: Page) => {
    if (closedReason(page.item)) return renderEntry(page.item);
    return (
      <Link
        key={page.path}
        href={page.href(orgSlug)}
        aria-current={page.path === currentPath ? "page" : undefined}
        className={`${itemClasses} flex-col items-start text-text-muted data-hovered:bg-surface-hover`}
      >
        <span>{t(page.name)}</span>
        {query && page.name !== page.parent ? (
          <span className="text-sm">{t(page.parent)}</span>
        ) : null}
      </Link>
    );
  };
  const renderGroup = (
    key: string,
    title: string,
    Icon: ComponentType<SVGProps<SVGSVGElement>>,
    rows: React.ReactNode[],
  ) => {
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
        {open ? rows : null}
      </div>
    );
  };
  const groups = categories.flatMap(({ id, icon, items }) => {
    const rows = query
      ? items
          .flatMap((item) => pagesOf(closedReason(item) ? { ...item, pages: undefined } : item))
          .filter(found)
          .map(renderPage)
      : items.map(renderEntry);
    return rows.length > 0
      ? [renderGroup(id, t(`setup.categories.${id}` as MessageKey), icon, rows)]
      : [];
  });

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
      {!query && frequent.length > 0
        ? renderGroup(FREQUENT, t("shell.frequentlyUsed"), History, frequent.map(renderPage))
        : null}
      {groups}
      {query && groups.length === 0 ? (
        <p className="px-3 py-2 text-sm text-text-muted">{t("shell.settingsNoMatch")}</p>
      ) : null}
    </nav>
  );
}
