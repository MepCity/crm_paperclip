"use client";

import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuDivider, MenuItem, MenuSection, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";

export interface ShellOrganization {
  name: string;
  slug: string;
}

export function OrganizationSwitcher({
  organizations,
  currentSlug,
  hasAbm = false,
}: {
  organizations: readonly ShellOrganization[];
  currentSlug: string;
  /** Whether the viewer may open account-based marketing; then the menu switches to it and back. */
  hasAbm?: boolean;
}) {
  const router = useRouter();
  const t = useUiTranslations();
  const pathname = usePathname();
  const abmPath = `/crm/${currentSlug}/abm`;
  const isAbm = pathname === abmPath || pathname?.startsWith(`${abmPath}/`);
  const apps = [
    { id: ":crm", name: t("shell.appCrm"), href: `/crm/${currentSlug}` },
    { id: ":abm", name: t("shell.abm"), href: abmPath },
  ];
  const current = organizations.find((org) => org.slug === currentSlug);
  const switcherLabel = current
    ? t("shell.organizationSwitcherFor", { name: current.name })
    : t("shell.organizationSwitcher");
  return (
    <MenuTrigger>
      <Button
        variant="rail"
        size="selector"
        aria-label={switcherLabel}
        className="h-(--size-rail-product-selector-height) min-w-0 gap-(--size-rail-product-gap) "
      >
        <Icons.building className="size-(--size-rail-product-mark) shrink-0" aria-hidden />
        <span className="truncate">{current?.name}</span>
        <Icons.productCaretDown
          className="w-(--size-rail-product-caret) h-[calc(var(--size-rail-product-caret)/2)] shrink-0 text-rail-text"
          aria-hidden
        />
      </Button>
      <Menu
        appearance="measured"
        aria-label={t("shell.organizations")}
        selectionMode="single"
        selectedKeys={[currentSlug]}
        onAction={(key) =>
          router.push(
            apps.find(({ id }) => id === key)?.href ??
              (key === ":create-organization" ? "/orgs/new" : `/crm/${String(key)}`),
          )
        }
      >
        {hasAbm && (
          <MenuSection
            aria-label={t("shell.apps")}
            selectionMode="single"
            selectedKeys={[isAbm ? ":abm" : ":crm"]}
          >
            {apps.map(({ id, name }) => (
              <MenuItem appearance="measured" id={id} key={id} textValue={name}>
                {({ isSelected }) => (
                  <>
                    <span className="flex-1 truncate">{name}</span>
                    {isSelected && (
                      <Icons.check className="size-(--size-menu-icon) shrink-0" aria-hidden />
                    )}
                  </>
                )}
              </MenuItem>
            ))}
          </MenuSection>
        )}
        {hasAbm && <MenuDivider />}
        {organizations.map((org) => (
          <MenuItem appearance="measured" id={org.slug} key={org.slug} textValue={org.name}>
            {({ isSelected }) => (
              <>
                <span className="flex-1 truncate">{org.name}</span>
                {isSelected && (
                  <Icons.check className="size-(--size-menu-icon) shrink-0" aria-hidden />
                )}
              </>
            )}
          </MenuItem>
        ))}
        <MenuItem
          appearance="measured"
          id=":create-organization"
          textValue={t("shell.createOrganization")}
        >
          <Icons.plus className="size-(--size-menu-icon)" aria-hidden />
          {t("shell.createOrganization")}
        </MenuItem>
      </Menu>
    </MenuTrigger>
  );
}
