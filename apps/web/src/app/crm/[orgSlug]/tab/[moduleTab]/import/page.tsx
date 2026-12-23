import { notesParentModules } from "@crm/core/records/note-parents";
import { canImport } from "@crm/core/transfer/types";
import { notFound } from "next/navigation";
import {
  ImportPageTitle,
  ImportWizardScreen,
} from "@/components/records/transfer/transfer-screens";
import type { MessageKey } from "@/i18n/catalogs";
import { getUiTranslations } from "@/i18n/request";
import { requireOrgContext } from "@/lib/session";
import { requireModuleScreen } from "@/modules/module-route";

type Props = {
  params: Promise<{ orgSlug: string; moduleTab: string }>;
  searchParams: Promise<{ content?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: Props) {
  const { moduleTab } = await params;
  const { content } = await searchParams;
  const definition = requireModuleScreen(moduleTab);
  const t = await getUiTranslations();
  if (content === "notes") return { title: t("records.transfer.importItem.Notes") };
  return {
    title: t("records.transfer.title", {
      module: t(`metadata.modules.${definition.apiName}.plural` as MessageKey),
    }),
  };
}

export default async function ModuleImportPage({ params, searchParams }: Props) {
  const { orgSlug, moduleTab } = await params;
  const { content } = await searchParams;
  const definition = requireModuleScreen(moduleTab);
  const parent = definition.apiName;
  if (!canImport(parent)) notFound();
  const notes = content === "notes";
  if (notes && !(notesParentModules as readonly string[]).includes(parent)) notFound();
  await requireOrgContext(orgSlug);
  return (
    <>
      <ImportPageTitle module={notes ? "Notes" : parent} />
      <ImportWizardScreen
        module={notes ? "Notes" : parent}
        {...(notes ? { parentModule: parent } : {})}
      />
    </>
  );
}
