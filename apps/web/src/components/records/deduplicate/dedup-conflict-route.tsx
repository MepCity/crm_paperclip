"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModule } from "@/lib/api/client/hooks";
import { moduleListDefaultPath } from "@/lib/crm-paths";
import type { ModuleScreenDefinition } from "@/modules/types";
import { DEDUP_MAX_FIELDS, resolveDedupFields } from "./dedup-config";
import { DedupConflictGroups } from "./dedup-conflict-screen";

/** Reads the match fields off the address and shows only fields the module still offers. */
export function DedupConflictRoute({
  orgSlug,
  definition,
}: {
  orgSlug: string;
  definition: ModuleScreenDefinition;
}) {
  const t = useUiTranslations();
  const metadataDisplay = useMetadataDisplayAdapter();
  const router = useRouter();
  const moduleQuery = useModule(definition.apiName);
  const searchParams = useSearchParams();
  const listHref = moduleListDefaultPath(orgSlug, definition.tab);
  const fieldsParam = searchParams.get("fields") ?? "";
  const apiNames = useMemo(
    () => fieldsParam.split(",").filter(Boolean).slice(0, DEDUP_MAX_FIELDS),
    [fieldsParam],
  );

  const panelNames = useMemo(
    () =>
      moduleQuery.data
        ? resolveDedupFields(definition.apiName, moduleQuery.data.fields).map((f) => f.apiName)
        : [],
    [moduleQuery.data, definition.apiName],
  );
  const knownNames = apiNames.filter((apiName) => panelNames.includes(apiName));

  useEffect(() => {
    if (!moduleQuery.isSuccess) return;
    if (knownNames.length === 0) router.replace(listHref);
  }, [moduleQuery.isSuccess, knownNames.length, router, listHref]);

  // A rejected metadata lookup leaves no field panel to show, but it is an error the user has
  // to see and retry, not a reason to drop them back on the list.
  if (moduleQuery.isError) {
    return (
      <div className="dedup-conflict flex flex-col gap-4 p-6">
        <Alert variant="danger">{t("common.pageError")}</Alert>
        <Button
          variant="secondary"
          className="self-start"
          onPress={() => void moduleQuery.refetch()}
        >
          {t("common.actions.retry")}
        </Button>
      </div>
    );
  }

  if (moduleQuery.isLoading || !moduleQuery.data || knownNames.length === 0) {
    return <div className="dedup-conflict p-6" aria-busy="true" />;
  }

  return (
    <DedupConflictGroups
      module={definition.apiName}
      pluralLabel={metadataDisplay.getModulePlural(definition.apiName, definition.pluralLabel)}
      linkField={definition.list.linkField}
      fields={moduleQuery.data.fields}
      apiNames={knownNames}
      listHref={listHref}
      merge={definition.merge}
    />
  );
}
