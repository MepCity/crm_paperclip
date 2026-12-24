"use client";

import { RecordDeletedError } from "@crm/core/errors";
import { isMadeModule } from "@crm/core/records/made-modules";
import { usePathname } from "next/navigation";
import { Link } from "@/components/ui/link";
import { useModuleNames, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { isShutModule } from "@/lib/access/module-allows";
import { moduleListDefaultPath, recycleBinPath } from "@/lib/crm-paths";
import { resolveModuleScreen } from "@/modules/registry";

/** The list of the module a record address belongs to; null when the address names no module. */
function useModuleListLink(): { href: string; plural: string } | null {
  const adapter = useMetadataDisplayAdapter();
  const names = useModuleNames();
  const permissions = usePermissions();
  const [, crm, orgSlug, tab, moduleTab, ...rest] = (usePathname() ?? "").split("/");
  if (crm !== "crm" || !orgSlug || tab !== "tab" || rest.length === 0) return null;
  const screen = moduleTab ? resolveModuleScreen(moduleTab) : undefined;
  if (!screen || (isMadeModule(screen.apiName) && !names?.[screen.apiName])) return null;
  if (isShutModule(permissions, screen.apiName)) return null;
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

/**
 * The body for a record address that opens nothing. A deleted record is named as such only when
 * the server said so, which it does only to a reader who could see the record.
 */
export function RecordNotFoundMessage({ error }: { error: Error }) {
  return error instanceof RecordDeletedError ? (
    <RecordDeletedMessage restorable={error.restorable} />
  ) : (
    <NotFoundMessage />
  );
}

export function RecordDeletedMessage({ restorable }: { restorable: boolean }) {
  const t = useUiTranslations();
  const orgSlug = (usePathname() ?? "").split("/")[2];
  const list = useModuleListLink();
  return (
    <>
      <p className="text-md">{t("common.actionImpossible")}</p>
      <p className="mt-3 text-md">
        {t(restorable ? "common.recordDeleted" : "common.recordDeletedAskAdmin")}
      </p>
      {restorable && orgSlug ? (
        <p className="mt-3 text-md">
          <Link href={recycleBinPath(decodeURIComponent(orgSlug))}>
            {t("common.openRecycleBin")}
          </Link>
        </p>
      ) : null}
      {list ? (
        <p className="mt-3 text-md">
          <Link href={list.href}>{t("common.backToList", { plural: list.plural })}</Link>
        </p>
      ) : null}
    </>
  );
}
