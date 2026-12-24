"use client";

import type { ModuleApiName } from "@crm/core/records";
import { isTransferModule } from "@crm/core/transfer/types";
import { useState } from "react";
import { AddToCampaignsDialog } from "@/components/records/campaigns/add-to-campaigns-dialog";
import { CreateTasksDialog } from "@/components/records/list/create-tasks-dialog";
import { SelectionTagsDialog } from "@/components/records/list/selection-tags-dialog";
import { ExportLauncher } from "@/components/records/transfer/export-launcher";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { abmContacts } from "./actions";
import { useFigures } from "./parts";

/** What can be done with the selected accounts, as far as the reader has the rights. */
export function MemberActions({
  orgSlug,
  module,
  ids,
  hasContacts,
  onDone,
}: {
  orgSlug: string;
  module: string;
  ids: readonly string[];
  /** Whether contacts of the CRM belong to these accounts. */
  hasContacts: boolean;
  onDone(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const { number } = useFigures();
  const [open, setOpen] = useState<"tag" | "task" | "export" | null>(null);
  const [contacts, setContacts] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const recordModule = module as ModuleApiName;

  async function addToCampaign() {
    setBusy(true);
    const found = await abmContacts(orgSlug, [...ids]).catch(() => null);
    setBusy(false);
    if (found?.status !== "success") {
      toast({
        variant: "danger",
        title: found?.status === "error" ? found.message : t("common.error"),
      });
      return;
    }
    if (!found.ids.length) {
      toast({ variant: "danger", title: t("abm.noContacts") });
      return;
    }
    if (found.found > found.ids.length)
      toast({
        variant: "success",
        title: t("abm.manyContacts", {
          found: number(found.found),
          count: number(found.ids.length),
        }),
      });
    setContacts(found.ids);
  }
  const finish = () => {
    setOpen(null);
    setContacts(null);
    onDone();
  };
  const may = {
    tag: permissions?.tools.tags ?? true,
    task: permissions?.modules.Tasks?.create ?? true,
    campaign: hasContacts && (permissions?.modules.Campaigns?.view ?? true),
    export: isTransferModule(module) && (permissions?.modules[module]?.export ?? true),
  };
  return (
    <>
      {(["tag", "task"] as const).map(
        (kind) =>
          may[kind] && (
            <Button key={kind} variant="secondary" size="sm" onPress={() => setOpen(kind)}>
              {t(`abm.${kind}`)}
            </Button>
          ),
      )}
      {may.campaign && (
        <Button
          variant="secondary"
          size="sm"
          isDisabled={busy}
          onPress={() => void addToCampaign()}
        >
          {t("abm.campaign")}
        </Button>
      )}
      {may.export && (
        <Button variant="secondary" size="sm" onPress={() => setOpen("export")}>
          {t("abm.export")}
        </Button>
      )}
      {open === "tag" && (
        <SelectionTagsDialog
          orgSlug={orgSlug}
          module={module}
          recordIds={ids}
          onOpenChange={(isOpen) => !isOpen && setOpen(null)}
          onSuccess={() => {
            toast({ variant: "success", title: t("abm.done") });
            finish();
          }}
        />
      )}
      {open === "task" && (
        <CreateTasksDialog
          module={recordModule}
          recordIds={ids}
          onClose={() => setOpen(null)}
          onDone={finish}
        />
      )}
      {contacts && (
        <AddToCampaignsDialog
          module="Contacts"
          recordIds={contacts}
          onCancel={() => setContacts(null)}
          onDone={() => {
            toast({ variant: "success", title: t("abm.done") });
            finish();
          }}
        />
      )}
      {open === "export" && isTransferModule(module) && (
        <ExportLauncher
          module={module}
          moduleLabel={display.getModulePlural(module)}
          selectedIds={[...ids]}
          open
          onOpenChange={(isOpen) => !isOpen && setOpen(null)}
        />
      )}
    </>
  );
}
