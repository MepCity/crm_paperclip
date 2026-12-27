"use client";

import type { TransferModule } from "@crm/core";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Link } from "@/components/ui/link";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";

/** The top of the export page: what can be exported, and where an export begins. */
export function ExportStart({
  modules,
  backupHref,
  onStart,
}: {
  /** Modules the viewer may export; without any there is nothing to start. */
  modules: { id: TransferModule; name: string }[];
  /** Given to those who can open the backup page. */
  backupHref?: string;
  onStart(module: TransferModule): void;
}) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const [module, setModule] = useState<TransferModule | undefined>(modules[0]?.id);
  const title = t("records.transfer.startExport");
  return (
    <section className="mb-6 rounded-lg border border-border bg-surface p-6 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <header className="min-w-0 flex-1 basis-64">
          <h2 className="text-xl font-semibold text-text-strong">
            {t("records.transfer.exportDataTitle")}
          </h2>
          <p className="mt-2 text-sm leading-(--leading-settings-body) text-(--color-settings-description)">
            {t("records.transfer.exportDataLimit")} {t("records.transfer.exportDataBackup")}{" "}
            {backupHref ? (
              <Link href={backupHref} variant="text" className="underline">
                {t("records.transfer.exportDataBackupLink")}
              </Link>
            ) : (
              t("records.transfer.exportDataBackupLink")
            )}
          </p>
        </header>
        {modules.length > 0 && (
          <Button size="settings" className="ms-auto" onPress={() => setOpen(true)}>
            {title}
          </Button>
        )}
      </div>
      <DialogTrigger isOpen={open} onOpenChange={setOpen}>
        <Dialog title={title} aria-label={title}>
          {({ close }) => (
            <div className="flex flex-col gap-4">
              <Select
                label={t("records.transfer.moduleLabel")}
                items={modules}
                selectedKey={module}
                onSelectionChange={(key) => setModule(key as TransferModule)}
              >
                {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
              </Select>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onPress={close}>
                  {t("records.transfer.cancel")}
                </Button>
                <Button
                  isDisabled={!module}
                  onPress={() => {
                    close();
                    if (module) onStart(module);
                  }}
                >
                  {t("records.transfer.next")}
                </Button>
              </div>
            </div>
          )}
        </Dialog>
      </DialogTrigger>
    </section>
  );
}
