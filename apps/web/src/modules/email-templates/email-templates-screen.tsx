"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import { createFixtureTemplatesPort } from "./fixture-port";
import { createHttpTemplatesPort } from "./http-port";
import {
  type EmailTemplateContent,
  type EmailTemplateItem,
  type EmailTemplatesPort,
  TEMPLATE_MODULES,
} from "./port";
import { TemplateCreate } from "./template-create";
import { TemplateEditor } from "./template-editor";
import { TemplatesScreen } from "./templates-screen";

export interface EmailTemplatesScreenProps {
  port?: EmailTemplatesPort;
  orgSlug?: string;
}

export function EmailTemplatesScreen({ port: givenPort, orgSlug }: EmailTemplatesScreenProps) {
  const t = useUiTranslations();
  const modules = useWithMadeModules<string>(TEMPLATE_MODULES);
  const port = useMemo(
    () => givenPort ?? (orgSlug ? createHttpTemplatesPort(orgSlug) : createFixtureTemplatesPort()),
    [givenPort, orgSlug],
  );
  return (
    <TemplatesScreen<EmailTemplateItem>
      port={port}
      kind={{
        type: "email",
        modules,
        folders: [
          { id: "all", label: t("modules.templates.all"), holds: () => true },
          {
            id: "favorites",
            label: t("modules.templates.favorites"),
            holds: (item) => item.isFavorite,
          },
          {
            id: "associated",
            label: t("modules.templates.associated"),
            holds: (item) => item.isAssociated,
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
            label: t("modules.templates.public"),
            holds: (item) => item.visibility === "public",
          },
        ],
        hasStats: true,
        noteOf: (item) => (item.status === "draft" ? t("modules.templates.draft") : ""),
        canShare: (item) => item.status !== "draft",
        deleteMessage: (item) =>
          item.isAssociated ? t("modules.templates.deleteUsedMessage", { name: item.name }) : null,
        create: (props) => <TemplateCreate port={port} {...props} />,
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
  port: EmailTemplatesPort;
  id: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [template, setTemplate] = useState<EmailTemplateContent | null>(null);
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
  return (
    <TopAlignedModal
      isOpen
      isFullscreen
      // The editor asks before unsaved text is lost, so Escape closes only while loading.
      onOpenChange={(open) => !open && !template && onClose()}
      aria-labelledby={titleId}
      panelStyle={{ width: "100vw", top: 0, height: "100dvh", overflow: "auto" }}
    >
      {template ? (
        <TemplateEditor
          titleId={titleId}
          port={port}
          module={template.module}
          template={template}
          onSaved={onSaved}
          onClose={onClose}
        />
      ) : (
        <>
          <h2 id={titleId} className="sr-only">
            {t("modules.observedFlows.emailTemplateEditor")}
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
