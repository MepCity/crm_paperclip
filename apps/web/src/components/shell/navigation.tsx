"use client";

import type { TeamspaceMenu } from "@crm/core/teamspaces/model";
import { foldCase } from "@crm/core/text";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { TextField } from "@/components/ui/text-field";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiTranslations } from "@/i18n/client-provider";
import { useShellLabel } from "@/i18n/shell-labels";
import { usePermissions } from "@/lib/access";
import { useTeamspaces } from "@/modules/teamspaces/context";
import { type MenuBlock, menuBlocks } from "@/modules/teamspaces/menu";
import { useReadyMenu } from "@/modules/teamspaces/ready-menu";
import { TeamspaceIcon, TeamspaceSwitcher, teamspaceName } from "@/modules/teamspaces/switcher";
import {
  isNavLinkActive,
  isNavLinkAllowed,
  type NavConfig,
  type NavLink,
  navLinkIconClassName,
  shellNav,
} from "./nav";
import { ModuleSetupMenu, TeamspaceMenuButton } from "./setup-menus";

function NavigationLink({
  link,
  orgSlug,
  pathname,
  nested = false,
  flat = false,
}: {
  link: NavLink;
  orgSlug: string;
  pathname: string;
  nested?: boolean;
  /** Ungrouped teamspace row: top-level geometry with the muted module-icon colour. */
  flat?: boolean;
}) {
  const label = useShellLabel();
  const IconComponent = link.icon;
  const active = isNavLinkActive(link, orgSlug, pathname);
  const linkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (active && (link.id === "social" || link.id === "my-jobs") && linkRef.current) {
      linkRef.current.scrollIntoView?.({ block: "center", inline: "nearest" });
    }
  }, [active, link.id]);

  const name = label(link.id, link.label);
  const row = (
    <Link
      ref={linkRef}
      href={link.href(orgSlug)}
      variant={nested ? "railNested" : "rail"}
      aria-current={active ? "page" : undefined}
    >
      <span className={nested ? "ml-(--size-rail-nested-icon-offset) inline-flex" : "inline-flex"}>
        <IconComponent
          className={navLinkIconClassName(link, { nested: nested || flat, active })}
          aria-hidden
        />
      </span>
      <span>{name}</span>
    </Link>
  );
  if (!link.module || link.feature) return row;
  return (
    <div className="group/module-row relative">
      {row}
      <span className="absolute inset-y-0 right-1 flex items-center">
        <ModuleSetupMenu orgSlug={orgSlug} module={link.module} name={name} />
      </span>
    </div>
  );
}

/** The rows of a teamspace under their search. A folder whose name fits stays whole. */
function SearchedBlocks({
  blocks,
  space,
  orgSlug,
  pathname,
}: {
  blocks: readonly MenuBlock[];
  space: TeamspaceMenu | undefined;
  orgSlug: string;
  pathname: string;
}) {
  const label = useShellLabel();
  const t = useUiTranslations();
  const [query, setQuery] = useState("");
  const needle = foldCase(query.trim());
  const matches = (name: string) => foldCase(name).includes(needle);
  const found = blocks
    .map((block) =>
      block.kind === "folder" && matches(block.name ?? label(block.id, block.label))
        ? block
        : { ...block, links: block.links.filter((link) => matches(label(link.id, link.label))) },
    )
    .filter(({ links }) => links.length > 0);
  return (
    <>
      <div className="relative shrink-0 px-(--size-rail-inset) py-2">
        <TextField
          label={t("shell.searchInMenu")}
          placeholder={t("shell.searchMenu")}
          variant="filter-search"
          size="fill"
          filterSearchWrapperClassName="record-filter-search-wrap record-filter-search-wrap--fill [&_input]:border-rail-border! [&_input]:bg-transparent! [&_input]:text-rail-item-active-text! [&_input]:placeholder:text-rail-text! [&_svg]:text-rail-text!"
          value={query}
          onChange={setQuery}
        />
        {query && (
          <Button
            variant="railIcon"
            size="compact"
            aria-label={t("shell.clearMenuSearch")}
            onPress={() => setQuery("")}
            className="absolute inset-y-0 right-4 my-auto size-6"
          >
            <Icons.close className="size-4" aria-hidden />
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-(--size-rail-inset) pb-2">
        {needle && found.length === 0 && (
          <p role="status" className="px-(--size-rail-inset) text-sm text-rail-text">
            {t("shell.menuNoMatch")}
          </p>
        )}
        {found.map((block) =>
          block.kind === "folder" ? (
            <div key={block.id} className="shell-rail-folder relative">
              {space && (
                <span className="shell-rail-folder-action absolute top-1 right-7 z-10">
                  <TeamspaceMenuButton
                    orgSlug={orgSlug}
                    space={space}
                    name={block.name ?? label(block.id, block.label)}
                    folder={block.id}
                    canManage={false}
                  />
                </span>
              )}
              <Disclosure
                // What is found stands open; without a search the folder is as it was at first.
                key={needle ? "found" : "all"}
                label={block.name ?? label(block.id, block.label)}
                icon={block.icon}
                variant="rail"
                defaultExpanded
              >
                <div className="flex flex-col gap-(--size-rail-nested-row-gap) pt-(--size-rail-nested-row-gap)">
                  {block.links.map((link) => (
                    <NavigationLink
                      key={link.id}
                      link={link}
                      orgSlug={orgSlug}
                      pathname={pathname}
                      nested
                    />
                  ))}
                </div>
              </Disclosure>
            </div>
          ) : (
            <div
              key={block.id}
              className="mt-(--size-rail-nested-row-gap) flex flex-col gap-(--size-rail-nested-row-gap)"
            >
              {block.links.map((link) => (
                <NavigationLink
                  key={link.id}
                  link={link}
                  orgSlug={orgSlug}
                  pathname={pathname}
                  flat
                />
              ))}
            </div>
          ),
        )}
      </div>
    </>
  );
}

/** A row of the folded menu: its icon over its name. */
const foldedClass = (active: boolean) =>
  `flex h-14! w-full shrink-0 flex-col! items-center! justify-center! gap-1! rounded-none! px-1! text-(length:--size-rail-folded-label)! ${active ? "bg-rail-item-active" : ""}`;

function FoldedLink({
  link,
  orgSlug,
  pathname,
}: {
  link: NavLink;
  orgSlug: string;
  pathname: string;
}) {
  const label = useShellLabel();
  const active = isNavLinkActive(link, orgSlug, pathname);
  const name = label(link.id, link.label);
  return (
    <TooltipTrigger>
      <Link
        href={link.href(orgSlug)}
        variant="rail"
        aria-current={active ? "page" : undefined}
        className={foldedClass(active)}
      >
        <link.icon aria-hidden className={navLinkIconClassName(link, { nested: false, active })} />
        <span className="max-w-full truncate">{name}</span>
      </Link>
      <Tooltip placement="right">{name}</Tooltip>
    </TooltipTrigger>
  );
}

/** The teamspace in the folded menu; its rows open beside it and close once one is chosen. */
function FoldedSection({
  name,
  icon,
  isActive,
  pathname,
  children,
}: {
  name: string;
  icon: string;
  isActive: boolean;
  pathname: string;
  children: ReactNode;
}) {
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  return (
    <PopoverTrigger
      isOpen={openedAt === pathname}
      onOpenChange={(open) => setOpenedAt(open ? pathname : null)}
    >
      <TooltipTrigger>
        <Button variant="rail" className={foldedClass(isActive)}>
          <TeamspaceIcon icon={icon} name={name} />
          <span className="max-w-full truncate">{name}</span>
        </Button>
        <Tooltip placement="right">{name}</Tooltip>
      </TooltipTrigger>
      <Popover
        title={name}
        hideTitle
        placement="right bottom"
        className="shell-folded-popover border-rail-border! bg-rail-surface!"
        contentClassName="flex max-h-[80dvh] w-(--size-rail-width) flex-col p-0!"
      >
        {children}
      </Popover>
    </PopoverTrigger>
  );
}

export function Navigation({
  orgSlug,
  config = shellNav,
  folded = false,
}: {
  orgSlug: string;
  config?: NavConfig;
  /** Icons alone, with the teamspace behind a button. */
  folded?: boolean;
}) {
  const label = useShellLabel();
  const t = useUiTranslations();
  const pathname = usePathname();
  const permissions = usePermissions();
  const ready = useReadyMenu();
  const { spaces, current } = useTeamspaces();
  const space = spaces.find(({ id }) => id === current);
  const topLinks = config.links.filter((link) => isNavLinkAllowed(link, permissions));
  const sections = config.sections
    .map((section) => ({
      ...section,
      blocks: menuBlocks(ready(section), space, permissions?.teamModules),
    }))
    // An empty teamspace must not take the way out of it with it.
    .filter(({ blocks }) => blocks.length > 0 || spaces.length > 0);
  if (folded)
    return (
      <nav
        aria-label={t("shell.navigation")}
        className="flex w-16 min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-2"
      >
        {topLinks.map((link) => (
          <FoldedLink key={link.id} link={link} orgSlug={orgSlug} pathname={pathname} />
        ))}
        {sections.map((section) => (
          <FoldedSection
            key={section.id}
            name={space ? teamspaceName(space, t) : label(section.id, section.label)}
            icon={space?.icon ?? ""}
            isActive={section.blocks.some(({ links }) =>
              links.some((link) => isNavLinkActive(link, orgSlug, pathname)),
            )}
            pathname={pathname}
          >
            <SearchedBlocks
              blocks={section.blocks}
              space={space}
              orgSlug={orgSlug}
              pathname={pathname}
            />
          </FoldedSection>
        ))}
      </nav>
    );
  return (
    <nav aria-label={t("shell.navigation")} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-(--size-rail-row-gap) px-(--size-rail-inset) pt-(--size-rail-nav-start) pb-(--size-rail-teamspace-top)">
        {topLinks.map((link) => (
          <NavigationLink key={link.id} link={link} orgSlug={orgSlug} pathname={pathname} />
        ))}
      </div>
      {sections.map((section) => (
        <section
          key={section.id}
          aria-label={label(section.id, section.label)}
          className="flex min-h-0 flex-1 flex-col border-t border-rail-border pt-(--size-rail-teamspace-top)"
        >
          <div className="mx-(--size-rail-selector-inset) flex h-(--size-rail-selector-height) shrink-0 items-center justify-between text-base font-semibold text-rail-text">
            {spaces.length > 0 ? (
              <TeamspaceSwitcher orgSlug={orgSlug} />
            ) : (
              label(section.id, section.label)
            )}
            {space && (
              <TeamspaceMenuButton
                orgSlug={orgSlug}
                space={space}
                name={teamspaceName(space, t)}
                canManage={spaces.some(({ canEdit }) => canEdit)}
              />
            )}
          </div>
          <SearchedBlocks
            blocks={section.blocks}
            space={space}
            orgSlug={orgSlug}
            pathname={pathname}
          />
        </section>
      ))}
    </nav>
  );
}
