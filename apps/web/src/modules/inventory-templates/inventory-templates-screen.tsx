"use client";

import { INVENTORY_TEMPLATE_MODULES, MERGE_MODULES } from "@crm/core/inventory-templates/model";
import { useEffect, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import { type TemplateKind, TemplatesScreen } from "@/modules/email-templates/templates-screen";
import { InventoryTemplateCreate } from "./create";
import { InventoryTemplateEditor } from "./editor";
import {
  createInventoryTemplatesPort,
  type InventoryTemplateContent,
  type InventoryTemplateItem,
  type InventoryTemplatesPort,
} from "./port";
import { shownName } from "./shown-name";

/** Settings › Templates › Inventory. */
export function InventoryTemplatesScreen({
  orgSlug,
  port: givenPort,
}: {
  orgSlug: string;
  port?: InventoryTemplatesPort;
}) {
  const t = useUiTranslations();
  const port = useMemo(
    () => givenPort ?? createInventoryTemplatesPort(orgSlug),
    [givenPort, orgSlug],
  );
  const nameOf = (item: InventoryTemplateItem) => shownName(t, item);
  return (
    <TemplatesScreen<InventoryTemplateItem>
      port={port}
      kind={{
        type: "inventory",
        modules: INVENTORY_TEMPLATE_MODULES,
        folders: standardFolders(t, "inventoryTemplates.publicFolder"),
        nameOf,
        noteOf: (item) => (item.isDefault ? t("inventoryTemplates.default") : ""),
        canChange: (item) => item.canEdit,
        sharesEditing: true,
        actions: (item) => [
          item.isDefault
            ? {
                id: "default",
                label: t("inventoryTemplates.stopDefault"),
                // The ready template is the default as long as no other one is.
                isDisabled: item.isReady,
                run: async () => {
                  await port.setDefault(item.id, false);
                  toast({ variant: "success", title: t("inventoryTemplates.defaultCleared") });
                },
              }
            : {
                id: "default",
                label: t("inventoryTemplates.makeDefault"),
                isDisabled: item.visibility !== "public",
                run: async () => {
                  await port.setDefault(item.id, true);
                  toast({
                    variant: "success",
                    title: t("inventoryTemplates.defaultSaved", { name: nameOf(item) }),
                  });
                },
              },
        ],
        create: (props) => <InventoryTemplateCreate port={port} {...props} />,
        edit: (props) => <TemplateEdit port={port} {...props} />,
      }}
    />
  );
}

/** The folders everybody has. */
const standardFolders = (
  t: (key: MessageKey) => string,
  publicLabel: MessageKey,
): TemplateKind<InventoryTemplateItem>["folders"] => [
  { id: "all", label: t("modules.templates.all"), holds: () => true },
  {
    id: "favorites",
    label: t("modules.templates.favorites"),
    holds: (item) => item.isFavorite,
  },
  {
    id: "created-by-me",
    label: t("modules.templates.createdByMe"),
    holds: (item) => item.isMine,
  },
  {
    id: "shared-with-me",
    label: t("modules.templates.sharedWithMe"),
    holds: (item) => !item.isMine && item.visibility === "shared",
  },
  {
    id: "public",
    label: t(publicLabel),
    holds: (item) => item.visibility === "public",
  },
];

/** Settings › Templates › Mail Merge: the same list and editor for letters of any module. */
export function MergeTemplatesScreen({
  orgSlug,
  port: givenPort,
}: {
  orgSlug: string;
  port?: InventoryTemplatesPort;
}) {
  const t = useUiTranslations();
  const modules = useWithMadeModules(MERGE_MODULES);
  const port = useMemo(
    () => givenPort ?? createInventoryTemplatesPort(orgSlug, "merge"),
    [givenPort, orgSlug],
  );
  return (
    <TemplatesScreen<InventoryTemplateItem>
      port={port}
      kind={{
        type: "merge",
        modules,
        folders: standardFolders(t, "inventoryTemplates.merge.publicFolder"),
        canChange: (item) => item.canEdit,
        sharesEditing: true,
        create: (props) => <InventoryTemplateCreate port={port} use="merge" {...props} />,
        edit: (props) => <TemplateEdit port={port} {...props} />,
      }}
    />
  );
}

function TemplateEdit({
  port,
  id,
  onSaved,
  onClose,
}: {
  port: InventoryTemplatesPort;
  id: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [template, setTemplate] = useState<InventoryTemplateContent | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  useEffect(() => {
    let live = true;
    port.get(id).then(
      (found) => live && setTemplate(found),
      (failure) => live && setError(documentErrorKey(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, id]);
  // A ready template keeps following the language until somebody names it.
  const shown = template ? { ...template, name: shownName(t, template) } : null;
  return (
    <TopAlignedModal
      isOpen
      isFullscreen
      onOpenChange={(open) => !open && !template && onClose()}
      aria-labelledby={titleId}
      panelStyle={{ width: "100vw", top: 0, height: "100dvh", overflow: "auto" }}
    >
      {template && shown ? (
        <InventoryTemplateEditor
          titleId={titleId}
          port={{
            ...port,
            update: (templateId, input) =>
              port.update(
                templateId,
                "name" in input && input.name === shown.name
                  ? { ...input, name: template.name }
                  : input,
              ),
          }}
          module={template.module}
          template={shown}
          initial={template.definition}
          onSaved={onSaved}
          onClose={onClose}
        />
      ) : (
        <>
          <h2 id={titleId} className="sr-only">
            {t("inventoryTemplates.editor")}
          </h2>
          {error ? (
            <div className="space-y-4 p-8">
              <ErrorText error={error} />
              <Button variant="secondary" onPress={onClose}>
                {t("common.actions.close")}
              </Button>
            </div>
          ) : (
            <Spinner />
          )}
        </>
      )}
    </TopAlignedModal>
  );
}
