"use client";

import type { ExportJob, ExportRequest, ImportJob, TransferModule } from "@crm/core";
import { TRANSFER_MODULES } from "@crm/core/transfer/types";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { isSettingsPageAllowed } from "@/components/shell/nav";
import { PageTitle } from "@/components/shell/page-title";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { useAdminPermission, usePermissions } from "@/lib/access";
import { useExportHistory, useImportHistory, useTransferClient } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import {
  dataBackupPath,
  importHistoryPath,
  moduleImportPath,
  moduleListDefaultPath,
} from "@/lib/crm-paths";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { createImportFields } from "@/modules/settings-modules/import-fields";
import { ExportStart } from "./export/export-start";
import { ExportLauncher } from "./export-launcher";
import { ExportHistory } from "./history/export-history";
import { ImportHistory } from "./history/import-history";
import { ImportWizard } from "./import/import-wizard";
import type { ImportWizardClient, NewImportField } from "./import/types";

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
            createFields: async (fields: NewImportField[]) => {
              const created = await createImportFields(orgSlug, module, fields);
              await queryClient.invalidateQueries({ queryKey: apiKeys.root(orgSlug) });
              return created;
            },
          }
        : {}),
      sampleCsvUrl: client.sampleCsvUrl(module),
      sampleXlsxUrl: client.sampleXlsxUrl(module),
      refusedRows: (job) => client.refusedRows(job.id),
      preview: (file, charset, delimiter, sheet) =>
        client.previewImport(module, {
          file,
          charset,
          ...(delimiter ? { delimiter } : {}),
          ...(sheet === undefined ? {} : { sheet }),
        }),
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
  const permissions = usePermissions();
  const history = useImportHistory();
  if (history.isError) {
    return <p role="alert">{t("records.transfer.importHistoryLoadError")}</p>;
  }
  return (
    <ImportHistory
      jobs={history.data ?? []}
      loading={history.isLoading}
      moduleLabel={moduleLabel}
      canImport={(module) => permissions?.modules[module]?.import !== false}
      importHref={(module) => moduleImportPath(orgSlug, module)}
      canUndo={(job: ImportJob) => job.status !== "undone"}
      loadRefused={(job) => client.refusedRows(job.id)}
      onUndo={async (job) => {
        await client.undoImport(job.id);
        await queryClient.invalidateQueries({ queryKey: apiKeys.imports(orgSlug) });
        await queryClient.invalidateQueries({ queryKey: apiKeys.root(orgSlug) });
      }}
    />
  );
}

/** What an export took, in the interface language. */
function useScopeLabel(): (job: ExportJob) => string {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  return ({ module, scope }) =>
    scope.kind === "selected"
      ? t("records.transfer.selectedRecords", { count: scope.count })
      : builtInViewLabel(
          { ...scope, isDefault: false },
          scope.plural,
          adapter.getModulePlural(module, scope.plural),
          t,
        );
}

/** The dialog to show: a new export of a module, or an earlier one that is repeated. */
type StartedExport = Omit<ExportRequest, "fields"> & {
  key: number;
  fields?: ExportRequest["fields"];
};

export function ExportHistoryScreen() {
  const moduleLabel = useModuleLabel();
  const scopeLabel = useScopeLabel();
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const client = useTransferClient();
  const history = useExportHistory();
  const permissions = usePermissions();
  const [started, setStarted] = useState<StartedExport | null>(null);
  const [open, setOpen] = useState(false);
  const canExport = (module: TransferModule) => permissions?.modules[module]?.export !== false;
  const modules = useWithMadeModules(TRANSFER_MODULES)
    .filter(canExport)
    .map((id) => ({ id, name: moduleLabel(id) }));
  const start = (request: Omit<StartedExport, "key">) => {
    // A new key: the dialog takes its first values when it is mounted.
    setStarted((last) => ({ ...request, key: (last?.key ?? 0) + 1 }));
    setOpen(true);
  };
  return (
    <>
      <ExportStart
        modules={modules}
        backupHref={
          isSettingsPageAllowed("data-backup", permissions) ? dataBackupPath(orgSlug) : undefined
        }
        onStart={(module) => start({ module })}
      />
      <h2 className="mb-4 text-xl font-semibold">{t("records.transfer.exportHistoryTitle")}</h2>
      {history.isError ? (
        <p role="alert">{t("records.transfer.exportHistoryLoadError")}</p>
      ) : (
        <ExportHistory
          jobs={history.data ?? []}
          loading={history.isLoading}
          moduleLabel={moduleLabel}
          scopeLabel={scopeLabel}
          canExport={canExport}
          downloadHref={(job) => client.exportDownloadUrl(job.id)}
          onRetry={(job) => start({ module: job.module, ...job.request })}
        />
      )}
      {started ? (
        <ExportLauncher
          key={started.key}
          module={started.module}
          moduleLabel={moduleLabel(started.module)}
          viewId={started.viewId}
          selectedIds={started.ids}
          initialFields={started.fields}
          open={open}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}
