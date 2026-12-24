import type { DocumentModule } from "@crm/core/inventory-templates/model";
import { READY_NAMES } from "@crm/core/inventory-templates/ready";
import type { MessageKey } from "@/i18n/catalogs";

/** A ready template is called in the reader's language until somebody gives it another name. */
export const shownName = (
  t: (key: MessageKey) => string,
  { module, name, isReady }: { module: DocumentModule; name: string; isReady: boolean },
): string =>
  isReady && name === READY_NAMES[module] ? t(`inventoryTemplates.ready.${module}`) : name;
