"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";

export interface ShellOrganization {
  name: string;
  slug: string;
}

export function OrganizationSwitcher({
  organizations,
  currentSlug,
}: {
  organizations: readonly ShellOrganization[];
  currentSlug: string;
}) {
  const router = useRouter();
  const t = useUiTranslations();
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
          router.push(key === ":create-organization" ? "/orgs/new" : `/crm/${String(key)}`)
        }
      >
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
