import { isDocumentModule } from "@crm/core/inventory-templates/model";
import { READY_NAMES } from "@crm/core/inventory-templates/ready";
import type { MessageKey } from "@/i18n/catalogs";

/** A ready template is called in the reader's language until somebody gives it another name. */
export const shownName = (
  t: (key: MessageKey) => string,
  { module, name, isReady }: { module: string; name: string; isReady: boolean },
): string =>
  isReady && isDocumentModule(module) && name === READY_NAMES[module]
    ? t(`inventoryTemplates.ready.${module}`)
    : name;
