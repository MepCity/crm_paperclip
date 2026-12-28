"use client";

import type { FieldValue, RecordData } from "@crm/core/records";
import { lookupRelatedListId } from "@crm/core/records/related-list-ids";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { moduleCreatePath, moduleRecordPath } from "@/lib/crm-paths";
import { useCustomLookups } from "@/lib/made-modules-context";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import { moduleEntry } from "@/modules/directory";
import type { ModuleScreenDefinition, RelatedListDefinition } from "@/modules/types";
import { RelatedCasesCardBody } from "./related-cases-card-body";

/** After the lists a module has in code. */
const FIRST_ORDER = 100;

/** One card for every lookup field the organization added that points to this record's module. */
export function useCustomRelatedLists(
  orgSlug: string,
  definition: ModuleScreenDefinition,
  record: RecordData | undefined,
): readonly RelatedListDefinition[] {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const lookups = useCustomLookups();
  const router = useRouter();
  return useMemo(() => {
    const target = definition.apiName;
    const incoming = lookups.filter(({ targets }) => targets.includes(target));
    return incoming.flatMap(({ module, field, label }, index): RelatedListDefinition[] => {
      const child = moduleEntry(module);
      if (!child) return [];
      const plural = display.getModulePlural(module, child.pluralLabel);
      const several = incoming.filter((other) => other.module === module).length > 1;
      const id = lookupRelatedListId(module, field);
      const { linkField } = child.list;
      const open = () => {
        if (!record) return;
        const name = definition.detail.header(record).title;
        writeRecordCreatePrefill(orgSlug, {
          module,
          fields: { [field]: { module: target, id: record.id, name } as FieldValue },
        });
        router.push(moduleCreatePath(orgSlug, child.tab));
      };
      return [
        {
          id,
          columnModule: module,
          title: several ? `${plural} (${label})` : plural,
          moduleKey: "P3",
          order: FIRST_ORDER + index,
          targetId: `related-list-${id}`,
          emptyStateText: t("records.chrome.noRecords"),
          ...(!moduleAllows(permissions, module, "create")
            ? {}
            : {
                upperControls: [
                  {
                    id: `new-${id}`,
                    label: t("records.chrome.new"),
                    type: "button" as const,
                    onAction: open,
                  },
                ],
              }),
          renderBody: ({ record: opened }) =>
            opened ? (
              <RelatedCasesCardBody
                module={module}
                lookupDefault
                titleField={linkField}
                managerRecord={opened}
                filterField={field}
                caseRecordPath={(recordId) => moduleRecordPath(orgSlug, child.tab, recordId)}
              />
            ) : null,
        },
      ];
    });
  }, [definition, display, lookups, orgSlug, permissions, record, router, t]);
}
