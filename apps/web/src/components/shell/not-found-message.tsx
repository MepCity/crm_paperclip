"use client";

import { usePathname } from "next/navigation";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleListDefaultPath } from "@/lib/crm-paths";
import { getModuleScreens } from "@/modules/registry";

/** The list of the module a record address belongs to; null when the address names no module. */
function useModuleListLink(): { href: string; plural: string } | null {
  const adapter = useMetadataDisplayAdapter();
  const [, crm, orgSlug, tab, moduleTab, ...rest] = (usePathname() ?? "").split("/");
  if (crm !== "crm" || !orgSlug || tab !== "tab" || rest.length === 0) return null;
  const screen = getModuleScreens().find((definition) => definition.tab === moduleTab);
  if (!screen) return null;
  const href = moduleListDefaultPath(decodeURIComponent(orgSlug), screen.tab);
  // The missing page is the list itself.
  if (rest.length === 1 && rest[0] === "list") return null;
  return { href, plural: adapter.getModulePlural(screen.apiName, screen.pluralLabel) };
}

/**
 * The one body every in-shell not-found screen shows: the organization route fallback, the module
 * list fallback and the record fallback. Keep the copy here; a screen adds its own wrapper,
 * `PageTitle` and controls around it.
 */
export function NotFoundMessage() {
  const t = useUiTranslations();
  const list = useModuleListLink();
  return (
    <>
      <p className="text-md">{t("common.notFound")}</p>
      {list ? (
        <p className="mt-3 text-md">
          <Link href={list.href}>{t("common.backToList", { plural: list.plural })}</Link>
        </p>
      ) : null}
    </>
  );
}
