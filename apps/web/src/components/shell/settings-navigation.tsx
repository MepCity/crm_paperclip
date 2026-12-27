"use client";

import { foldCase } from "@crm/core/text";
import { History } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  type ComponentType,
  type SVGProps,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access/permissions";
import { usePreference } from "@/lib/preferences";
import { openCategories, type SetupLinkItem, setupCategories } from "@/modules/setup/setup-data";
import { useClosedReason } from "@/modules/setup/use-closed-reason";
import { isNavLinkActive, settingsNav } from "./nav";

const itemClasses = "settings-nav-row data-hovered:bg-surface-hover";
const FREQUENT = "frequentlyUsed";
const FREQUENT_LIMIT = 5;
const DEFAULT_FREQUENT = [
  "modules",
  "users",
  "profiles",
  "email-configuration/email-settings",
  "workflow-rules",
];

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
  const navRef = useRef<HTMLDivElement>(null);
  const activeLinkRef = useRef<HTMLAnchorElement>(null);

  const [search, setSearch] = useState("");
  const [visitsRaw, setVisits] = usePreference("settings.navigation.visits", "{}");
  const [collapsedRaw, setCollapsed] = usePreference("settings.navigation.collapsed", "[]");
  const [interaction, setInteraction] = useState({
    path: pathname,
    group: "",
    collapsedActive: false,
  });
  if (interaction.path !== pathname) {
    setInteraction({ path: pathname, group: "", collapsedActive: false });
  }
  const firstVisitPath = useRef<string | null>(null);
  const visits = stored<Record<string, number>>(visitsRaw, {});
  const collapsed = stored<string[]>(collapsedRaw, []);
  const activeId = settingsNav.find((link) => isNavLinkActive(link, orgSlug, pathname))?.id;

  useEffect(() => {
    if (!pathname) return;
    if (firstVisitPath.current !== pathname) firstVisitPath.current = null;
    const timer = setTimeout(() => {
      const path = pageAt(orgSlug, pathname, window.location.search)?.path;
      if (!path) return;
      setVisits((raw) => {
        const counts = stored<Record<string, number>>(raw, {});
        if (Object.keys(counts).length === 0) firstVisitPath.current = pathname;
        return JSON.stringify({ ...counts, [path]: (counts[path] ?? 0) + 1 });
      });
    });
    return () => clearTimeout(timer);
  }, [orgSlug, pathname, setVisits]);

  const currentPath = pageAt(orgSlug, pathname ?? "", "")?.path;

  const query = foldCase(search.trim());
  const found = (page: Page) =>
    [page.name, page.parent].some((key) =>
      [t(key), ...texts.map((text) => text(key))].some((name) => foldCase(name).includes(query)),
    );
  const allowedPages = categories
    .flatMap(({ items }) => items.flatMap(pagesOf))
    .filter((page) => !closedReason(page.item));
  const visited = allowedPages
    .filter((page) => (visits[page.path] ?? 0) > 0)
    .sort((a, b) => (visits[b.path] ?? 0) - (visits[a.path] ?? 0))
    .slice(0, FREQUENT_LIMIT);
  const frequent =
    visited.length > 0 && firstVisitPath.current !== pathname
      ? visited
      : DEFAULT_FREQUENT.flatMap((path) => allowedPages.find((page) => page.path === path) ?? []);
  const frequentPaths = frequent.map(({ path }) => path).join(",");

  // Scroll only the links, keeping the home link, search and page content still.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Route, search and shortcuts can move the active link.
  useLayoutEffect(() => {
    const list = navRef.current;
    const link = activeLinkRef.current;
    if (!list || !link) return;
    const row = link.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    if (row.top < viewport.top) list.scrollTop += row.top - viewport.top;
    if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom;
  }, [pathname, query, frequentPaths]);

  const renderEntry = (item: SetupLinkItem) => {
    const reason = closedReason(item);
    const name = t(itemName(item.id));
    if (!item.href || reason) {
      return (
        <span
          key={item.id}
          title={reason ?? undefined}
          className={`${itemClasses} cursor-default opacity-70`}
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
        variant="body"
        className={itemClasses}
      >
        {name}
      </Link>
    );
  };
  const renderPage = (page: Page, pill = false) => {
    if (closedReason(page.item)) return renderEntry(page.item);
    const active = page.path === currentPath;
    return (
      <Link
        key={page.path}
        ref={active && !pill ? activeLinkRef : undefined}
        href={page.href(orgSlug)}
        aria-current={active ? "page" : undefined}
        variant="body"
        data-settings-pill={pill ? "" : undefined}
        aria-label={pill ? t("shell.settingsShortcut", { name: t(page.name) }) : undefined}
        className={`${itemClasses} ${query ? "settings-nav-result" : ""}`}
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
    containsActive = false,
  ) => {
    const clicked = interaction.path === pathname && interaction.group === key;
    const open =
      Boolean(query) ||
      !collapsed.includes(key) ||
      (containsActive && !interaction.collapsedActive);
    return (
      <div key={key} data-settings-nav-group={key}>
        <button
          type="button"
          aria-expanded={open}
          aria-disabled={query ? true : undefined}
          onClick={() => {
            if (query) return;
            setInteraction({
              path: pathname,
              group: key,
              collapsedActive: containsActive ? open : interaction.collapsedActive,
            });
            setCollapsed((raw) => {
              const otherGroups = stored<string[]>(raw, []).filter((group) => group !== key);
              return JSON.stringify(open ? [...otherGroups, key] : otherGroups);
            });
          }}
          className="flex h-(--size-settings-nav-group) w-full items-center gap-2 px-4 text-left text-(length:--text-settings-body) font-semibold hover:bg-surface-hover"
        >
          <Icon className="size-(--size-settings-nav-group-icon) shrink-0" aria-hidden="true" />
          <span className="flex-1">{title}</span>
          <Icons.chevronDown aria-hidden className={`size-3 ${open ? "rotate-180" : ""}`} />
        </button>
        <div
          aria-hidden={!open || undefined}
          inert={!open}
          data-animate={clicked && !query ? "" : undefined}
          className="settings-nav-rows"
        >
          <div>{rows}</div>
        </div>
      </div>
    );
  };
  const groups = categories.flatMap(({ id, icon, items }) => {
    const rows = query
      ? items
          .flatMap((item) => pagesOf(closedReason(item) ? { ...item, pages: undefined } : item))
          .filter(found)
          .map((page) => renderPage(page))
      : items.map(renderEntry);
    return rows.length > 0
      ? [
          renderGroup(
            id,
            t(`setup.categories.${id}` as MessageKey),
            icon,
            rows,
            items.some((item) => item.id === activeId),
          ),
        ]
      : [];
  });

  return (
    <nav aria-label={t("shell.settingsNavigation")} className="settings-navigation">
      <Link
        href={`/crm/${orgSlug}/settings`}
        className="flex h-(--size-settings-nav-head) shrink-0 items-center gap-2 px-4 text-(length:--text-settings-home-link)"
      >
        <Icons.arrowLeft className="size-4 shrink-0" aria-hidden />
        <span>{t("shell.setupHome")}</span>
      </Link>
      <div className="relative ml-2 mb-2 w-(--size-settings-nav-search-width) max-w-[calc(100%-0.5rem)] shrink-0">
        <Icons.filterSearch
          aria-hidden
          className="pointer-events-none absolute inset-y-0 my-auto left-2 size-4 text-text-muted"
        />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label={t("shell.settingsSearch")}
          placeholder={t("shell.settingsSearch")}
          className="h-(--size-settings-nav-search-height) w-full rounded-md border border-control-border bg-surface pr-2 pl-7 text-(length:--text-settings-body) focus:border-primary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring"
        />
      </div>
      <div ref={navRef} className="settings-nav-list">
        {!query && frequent.length > 0
          ? renderGroup(
              FREQUENT,
              t("shell.frequentlyUsed"),
              History,
              frequent.map((page) => renderPage(page, true)),
            )
          : null}
        {groups}
        {query && groups.length === 0 ? (
          <p className="px-3 py-2 text-sm text-text-muted">{t("shell.settingsNoMatch")}</p>
        ) : null}
      </div>
    </nav>
  );
}
