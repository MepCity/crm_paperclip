"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { Disclosure } from "@/components/ui/disclosure";
import { Link } from "@/components/ui/link";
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
      className={link.module ? "min-w-0 flex-1" : undefined}
    >
      <span className={nested ? "ml-(--size-rail-nested-icon-offset) inline-flex" : "inline-flex"}>
        <IconComponent
          className={navLinkIconClassName(link, { nested: nested || flat, active })}
          aria-hidden
        />
      </span>
      <span className={link.module ? "truncate" : undefined}>{name}</span>
    </Link>
  );
  if (!link.module || link.feature) return row;
  return (
    <div className="group flex items-center">
      {row}
      <ModuleSetupMenu orgSlug={orgSlug} module={link.module} name={name} />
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
  // A single teamspace offers no choice, but an empty one must not take the way out with it.
  const canSwitch = spaces.length > 1;
  const sections = config.sections
    .map((section) => ({
      ...section,
      blocks: menuBlocks(ready(section), space, permissions?.teamModules),
    }))
    .filter(({ blocks }) => blocks.length > 0 || canSwitch);
  return (
    <nav aria-label={t("shell.navigation")} className="flex-1 overflow-y-auto">
      <div
        className={`${sections.length ? "min-h-(--size-rail-pinned-region)" : ""} flex flex-col gap-(--size-rail-row-gap) px-(--size-rail-inset) pt-(--size-rail-nav-start)`}
      >
        {topLinks.map((link) => (
          <NavigationLink key={link.id} link={link} orgSlug={orgSlug} pathname={pathname} />
        ))}
      </div>
      {sections.map((section) => (
        <section
          key={section.id}
          aria-label={label(section.id, section.label)}
          className="border-t border-rail-border pt-(--size-rail-teamspace-top)"
        >
          <div className="ml-(--size-rail-selector-inset) flex h-(--size-rail-selector-height) items-center text-base font-semibold text-rail-text">
            {canSwitch ? (
              <TeamspaceSwitcher orgSlug={orgSlug} />
            ) : (
              space?.name || label(section.id, section.label)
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
          <div className="mt-(--size-rail-teamspace-group-gap) px-(--size-rail-inset)">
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
