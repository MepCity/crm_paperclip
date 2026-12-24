"use client";

import { foldCase } from "@crm/core/text";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Disclosure } from "@/components/ui/disclosure";
import { Link } from "@/components/ui/link";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useShellLabel } from "@/i18n/shell-labels";
import { usePermissions } from "@/lib/access";
import { useTeamspaces } from "@/modules/teamspaces/context";
import { menuBlocks } from "@/modules/teamspaces/menu";
import { useReadyMenu } from "@/modules/teamspaces/ready-menu";
import { TeamspaceSwitcher, teamspaceName } from "@/modules/teamspaces/switcher";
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
    <div className="group relative">
      {row}
      <span className="absolute inset-y-0 right-1 flex items-center">
        <ModuleSetupMenu orgSlug={orgSlug} module={link.module} name={name} />
      </span>
    </div>
  );
}

export function Navigation({
  orgSlug,
  config = shellNav,
}: {
  orgSlug: string;
  config?: NavConfig;
}) {
  const label = useShellLabel();
  const t = useUiTranslations();
  const pathname = usePathname();
  const permissions = usePermissions();
  const ready = useReadyMenu();
  const { spaces, current } = useTeamspaces();
  const space = spaces.find(({ id }) => id === current);
  const topLinks = config.links.filter((link) => isNavLinkAllowed(link, permissions));
  const [query, setQuery] = useState("");
  const needle = foldCase(query.trim());
  const matches = (link: NavLink) => foldCase(label(link.id, link.label)).includes(needle);
  const sections = config.sections
    .map((section) => ({
      ...section,
      blocks: menuBlocks(ready(section), space, permissions?.teamModules),
    }))
    // An empty teamspace must not take the way out of it with it.
    .filter(({ blocks }) => blocks.length > 0 || spaces.length > 0)
    .map((section) => ({
      ...section,
      blocks: section.blocks
        .map((block) => ({ ...block, links: block.links.filter(matches) }))
        .filter(({ links }) => links.length > 0),
    }));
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
          <div className="shrink-0 px-(--size-rail-inset) py-2">
            <TextField
              label={t("shell.searchInMenu")}
              placeholder={t("shell.searchMenu")}
              variant="filter-search"
              size="fill"
              filterSearchWrapperClassName="record-filter-search-wrap record-filter-search-wrap--fill [&_input]:border-rail-border! [&_input]:bg-transparent! [&_input]:text-rail-item-active-text! [&_input]:placeholder:text-rail-text! [&_svg]:text-rail-text!"
              value={query}
              onChange={setQuery}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-(--size-rail-inset) pb-2">
            {needle && section.blocks.length === 0 && (
              <p role="status" className="px-(--size-rail-inset) text-sm text-rail-text">
                {t("shell.menuNoMatch")}
              </p>
            )}
            {section.blocks.map((block) =>
              block.kind === "folder" ? (
                <div key={block.id} className="group relative">
                  {space && (
                    <span className="absolute top-1 right-8 z-10">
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
        </section>
      ))}
    </nav>
  );
}
