"use client";

import { isAutomationModule } from "@crm/core/automation/model";
import type { ModuleApiName } from "@crm/core/records";
import { isShareableModule } from "@crm/core/records/record-shares";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import { ShareRecordDialog } from "@/components/records/sharing/share-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { rememberSettingsReturn, type SettingsReturn } from "@/lib/settings-return";
import { BusinessCardDialog } from "./business-card-dialog";
import { ReviewHistoryDialog } from "./review-history-dialog";
import { useModuleSetup } from "./use-module-setup";

type Entry = RecordMenuGroup["items"][number];

interface RecordSetup {
  /** Gives the setup entries of a record menu their action, or the reason why there is none. */
  connect: (
    groups: readonly RecordMenuGroup[],
    page: {
      /** Title of the record, for the way back. */
      name: string;
      href: string;
      /** Singular name of the module, for the entry that arranges its details. */
      module: string;
      /** Arranges the related lists; absent on a page without them. */
      organize?: () => void;
    },
  ) => RecordMenuGroup[];
  /** Opens a settings page that leads back to the record. */
  openSettings: (path: string, page: SettingsReturn) => void;
  /** Address of the settings pages about this module; null without the right to customize. */
  customize: Record<"layouts" | "newDesign" | "buttons" | "newButton", string | null>;
  dialog: (cardFields: readonly string[], moduleName: string) => ReactNode;
}

/** The entries of the record menu that set up the page rather than change the record. */
export function useRecordSetup(
  orgSlug: string,
  module: ModuleApiName,
  recordId: string,
): RecordSetup {
  const t = useUiTranslations();
  const router = useRouter();
  const [open, setOpen] = useState<"card" | "review" | "share" | null>(null);
  const setup = useModuleSetup(orgSlug, module);
  const { settings, customizes, customizesAll } = setup;
  const ofModule = encodeURIComponent(module);

  const openSettings: RecordSetup["openSettings"] = (path, page) => {
    rememberSettingsReturn(orgSlug, { name: page.name, href: page.href });
    router.push(path);
  };
  return {
    openSettings,
    customize: {
      layouts: setup.layouts,
      buttons: customizes ? `${settings}/modules/${ofModule}/buttons` : null,
      newButton: customizes ? `${settings}/modules/${ofModule}/buttons/create?place=details` : null,
      newDesign: setup.newDesign("detail"),
    },
    connect(groups, page) {
      const to = (path: string) => () => openSettings(`${settings}/${path}`, page);
      const noRight = t("recordTools.page.noRight");
      const newScript = setup.newScript("detail");
      const targets: Record<string, { may: boolean; run?: () => void; reason?: string }> = {
        "customize-business-card": { may: customizes, run: () => setOpen("card") },
        "add-related-list": {
          may: page.organize !== undefined,
          run: page.organize,
          reason: t("recordTools.page.noLists"),
        },
        "review-history": { may: true, run: () => setOpen("review") },
        share: {
          may: isShareableModule(module),
          run: () => setOpen("share"),
          reason: t("recordTools.sharing.refusal.module"),
        },
        "add-kiosk": {
          may: customizesAll && isAutomationModule(module),
          run: to(`kiosk?create=1&module=${ofModule}`),
        },
        "create-button": {
          may: customizes,
          run: to(`modules/${ofModule}/buttons/create?place=details`),
        },
        "create-client-script": {
          may: newScript !== null,
          run: () => openSettings(newScript ?? "", page),
        },
      };
      const connected = (entry: Entry): Entry => {
        const organizes = /^organize-.+-details$/.test(entry.id);
        const item = organizes
          ? { ...entry, label: t("records.chrome.organizeDetails", { module: page.module }) }
          : entry;
        const target = targets[organizes ? "add-related-list" : item.id];
        if (!target) return item;
        if (!target.may)
          return {
            ...item,
            laterModule: item.laterModule ?? "M11",
            unavailableReason: target.reason ?? noRight,
          };
        const { laterModule: _, ...rest } = item;
        return { ...rest, onAction: target.run };
      };
      return groups.map((group) => ({ ...group, items: group.items.map(connected) }));
    },
    dialog: (cardFields, moduleName) =>
      open === "card" ? (
        <BusinessCardDialog
          orgSlug={orgSlug}
          module={module}
          current={cardFields}
          onClose={() => setOpen(null)}
        />
      ) : open === "share" ? (
        <ShareRecordDialog
          orgSlug={orgSlug}
          module={module}
          recordId={recordId}
          moduleName={moduleName}
          onClose={() => setOpen(null)}
        />
      ) : open === "review" ? (
        <ReviewHistoryDialog
          orgSlug={orgSlug}
          module={module}
          recordId={recordId}
          onClose={() => setOpen(null)}
        />
      ) : null,
  };
}
