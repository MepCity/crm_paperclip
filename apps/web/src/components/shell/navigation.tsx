"use client";

import { WEB_TAB_FOLDERS } from "@crm/core/web-tabs/model";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { Disclosure } from "@/components/ui/disclosure";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useShellLabel } from "@/i18n/shell-labels";
import { usePermissions } from "@/lib/access";
import { useMadeModules } from "@/lib/made-modules-context";
import { useWebTabLinks } from "@/modules/web-tabs/links-context";
import {
  isNavLinkActive,
  isNavLinkAllowed,
  madeModuleLink,
  type NavConfig,
  type NavLink,
  navLinkIconClassName,
  shellNav,
} from "./nav";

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

  return (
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
      <span>{label(link.id, link.label)}</span>
    </Link>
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
  const allowed = (links: readonly NavLink[]) =>
    links.filter((link) => isNavLinkAllowed(link, permissions));
  const made = useMadeModules()
    .filter((module) => !module.hidden)
    .map(madeModuleLink);
  const webTabs = useWebTabLinks();
  const topLinks = allowed(config.links);
  const sections = config.sections
    .map((section) => ({
      ...section,
      groups: section.groups
        .map((group) => ({
          ...group,
          links: [
            ...allowed(group.links),
            ...WEB_TAB_FOLDERS.flatMap((folder) => (folder === group.id ? webTabs(folder) : [])),
          ],
        }))
        .filter((group) => group.links.length > 0),
      // The organization's own modules follow the built-in ones, and its web tabs come last.
      links: section.links
        ? [...allowed([...section.links, ...made]), ...webTabs("root")]
        : section.links,
    }))
    .filter((section) => section.groups.length > 0 || (section.links?.length ?? 0) > 0);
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
            {label(section.id, section.label)}
          </div>
          <div className="mt-(--size-rail-teamspace-group-gap) px-(--size-rail-inset)">
            {section.groups.map((group) => (
              <Disclosure
                key={group.id}
                label={label(group.id, group.label)}
                icon={group.icon}
                variant="rail"
                defaultExpanded
              >
                <div className="flex flex-col gap-(--size-rail-nested-row-gap) pt-(--size-rail-nested-row-gap)">
                  {group.links.map((link) => (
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
            ))}
            {section.links?.length ? (
              <div className="mt-(--size-rail-nested-row-gap) flex flex-col gap-(--size-rail-nested-row-gap)">
                {section.links.map((link) => (
                  <NavigationLink
                    key={link.id}
                    link={link}
                    orgSlug={orgSlug}
                    pathname={pathname}
                    flat
                  />
                ))}
              </div>
            ) : null}
          </div>
        </section>
      ))}
    </nav>
  );
}
