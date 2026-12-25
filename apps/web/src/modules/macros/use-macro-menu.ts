"use client";

import { hasMacros } from "@crm/core/macros/model";
import type { ModuleApiName } from "@crm/core/records";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import type { MenuAction } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { macrosPath } from "@/lib/crm-paths";
import { rememberSettingsReturn } from "@/lib/settings-return";
import { createMacroPort } from "./port";

/**
 * The rows of "Run Macro": the macros of the module, then their two pages. The name of the page the
 * menu stands on is for the way back.
 */
export function useMacroMenu({
  orgSlug,
  module,
  isNeeded,
  onRun,
}: {
  orgSlug: string;
  module: ModuleApiName;
  /** The menu is open or about to be; before that nothing is read. */
  isNeeded: boolean;
  onRun: (id: string) => void;
}): (pageName: string) => NonNullable<MenuAction["submenu"]> {
  const t = useUiTranslations();
  const router = useRouter();
  const { data, isError } = useQuery({
    queryKey: apiKeys.macros(orgSlug, module),
    queryFn: () => createMacroPort(orgSlug, module).list(),
    enabled: isNeeded && hasMacros(module),
    refetchOnMount: "always",
  });
  const to = (pageName: string, ...segments: string[]) => {
    rememberSettingsReturn(orgSlug, {
      name: pageName,
      href: `${window.location.pathname}${window.location.search}`,
    });
    router.push(macrosPath(orgSlug, module, ...segments));
  };
  const macros = data?.data ?? [];
  return (pageName) => [
    ...(data
      ? []
      : [
          {
            id: "macros-wait",
            label: t(isError ? "macros.menu.failed" : "macros.menu.loading"),
            isDisabled: true,
          },
        ]),
    ...macros.map(({ id, name }) => ({
      id: `macro-${id}`,
      label: name,
      onAction: () => onRun(id),
    })),
    ...(data?.canCreate
      ? [
          {
            id: "create-macro",
            label: t("macros.list.create"),
            separatorBefore: macros.length > 0,
            onAction: () => to(pageName, "create"),
          },
        ]
      : []),
    ...(data && !macros.length && data.canCreate && !data.hasRuns
      ? []
      : [
          {
            id: "manage-macros",
            label: t("macros.manage.title"),
            separatorBefore: macros.length > 0 && !data?.canCreate,
            onAction: () => to(pageName),
          },
        ]),
  ];
}
