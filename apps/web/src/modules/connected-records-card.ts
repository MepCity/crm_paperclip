import type { ModuleApiName } from "@crm/core/records";
import { createElement } from "react";
import { ConnectedRecordsCard } from "@/components/records/links/connected-records-card";
import type { RelatedListDefinition } from "./types";

/** The Connected Records card of a module's record page. */
export const connectedRecordsCard =
  (module: ModuleApiName): NonNullable<RelatedListDefinition["renderCard"]> =>
  ({ record, recordPath, definition }) =>
    record
      ? createElement(ConnectedRecordsCard, {
          module,
          record,
          title: definition.title,
          targetId: definition.targetId,
          recordPath,
        })
      : undefined;
