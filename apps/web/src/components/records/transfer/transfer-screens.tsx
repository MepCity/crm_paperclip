"use client";

import type { ImportJob, TransferModule } from "@crm/core";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { PageTitle } from "@/components/shell/page-title";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useAdminPermission } from "@/lib/access";
import { useExportHistory, useImportHistory, useTransferClient } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { importHistoryPath, moduleImportPath, moduleListDefaultPath } from "@/lib/crm-paths";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { createImportFields } from "@/modules/settings-modules/import-fields";
import { ExportHistory } from "./history/export-history";
import { ImportHistory } from "./history/import-history";
import { ImportWizard } from "./import/import-wizard";
import type { ImportWizardClient } from "./import/types";

function moduleListPath(orgSlug: string, module: TransferModule): string {
  return moduleListDefaultPath(orgSlug, resolveModuleScreenByApiName(module)?.tab ?? module);
}

/** Plural module name in the interface language. */
function useModuleLabel(): (module: TransferModule) => string {
  const adapter = useMetadataDisplayAdapter();
  return (module) =>
    adapter.getModulePlural(module, resolveModuleScreenByApiName(module)?.pluralLabel);
}

export function ImportPageTitle({ module }: { module: TransferModule }) {
  const moduleLabel = useModuleLabel();
  const t = useUiTranslations();
  return <PageTitle title={t("records.transfer.title", { module: moduleLabel(module) })} />;
}

/** Notes are imported from a parent module's page: that module holds the records they belong to. */
export function ImportWizardScreen({
  module,
  parentModule,
}: {
  module: TransferModule;
  parentModule?: TransferModule;
}) {
  const moduleLabel = useModuleLabel();
  const orgSlug = useOrgSlug();
  const router = useRouter();
  const client = useTransferClient();
  const queryClient = useQueryClient();
  const mayCustomize = useAdminPermission("moduleCustomization");
  const wizardClient = useMemo<ImportWizardClient>(
    () => ({
      ...(mayCustomize && module !== "Notes"
        ? {
            createFields: async (labels: string[]) => {
              const created = await createImportFields(orgSlug, module, labels);
              await queryClient.invalidateQueries({ queryKey: apiKeys.root(orgSlug) });
              return created;
            },
          }
        : {}),
      sampleCsvUrl: client.sampleCsvUrl(module),
      preview: (file, charset, delimiter) =>
        client.previewImport(module, { file, charset, ...(delimiter ? { delimiter } : {}) }),
      run: async (uploadId, settings) => {
        const named = settings.defaults.some((item) => item.field === "$se_module");
        const job = await client.runImport(module, uploadId, {
          ...settings,
          defaults:
            parentModule && !named
              ? [...settings.defaults, { field: "$se_module", value: parentModule }]
              : settings.defaults,
        });
        await queryClient.invalidateQueries({ queryKey: apiKeys.imports(orgSlug) });
        await queryClient.invalidateQueries({ queryKey: apiKeys.root(orgSlug) });
        return job;
      },
    }),
    [client, mayCustomize, module, orgSlug, parentModule, queryClient],
  );
  const listPath = moduleListPath(orgSlug, parentModule ?? module);
  return (
    <ImportWizard
      module={module}
      moduleLabel={moduleLabel(module)}
      client={wizardClient}
      onCancel={() => router.push(listPath)}
      onDone={() => router.push(listPath)}
      historyHref={importHistoryPath(orgSlug)}
    />
  );
}

export function ImportHistoryScreen() {
  const moduleLabel = useModuleLabel();
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const client = useTransferClient();
  const queryClient = useQueryClient();
  const history = useImportHistory();
  if (history.isError) {
    return <p role="alert">{t("records.transfer.importHistoryLoadError")}</p>;
  }
  return (
    <ImportHistory
      jobs={history.data ?? []}
      loading={history.isLoading}
      moduleLabel={moduleLabel}
      importHref={(module) => moduleImportPath(orgSlug, module)}
      canUndo={(job: ImportJob) => job.status !== "undone"}
      onUndo={async (job) => {
        await client.undoImport(job.id);
        await queryClient.invalidateQueries({ queryKey: apiKeys.imports(orgSlug) });
        await queryClient.invalidateQueries({ queryKey: apiKeys.root(orgSlug) });
      }}
    />
  );
}

export function ExportHistoryScreen() {
  const moduleLabel = useModuleLabel();
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const router = useRouter();
  const client = useTransferClient();
  const history = useExportHistory();
  if (history.isError) {
    return <p role="alert">{t("records.transfer.exportHistoryLoadError")}</p>;
  }
  return (
    <ExportHistory
      jobs={history.data ?? []}
      loading={history.isLoading}
      moduleLabel={moduleLabel}
      downloadHref={(job) => client.exportDownloadUrl(job.id)}
      onRetry={(job) => router.push(moduleListPath(orgSlug, job.module))}
    />
  );
}
