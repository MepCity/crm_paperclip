"use client";

import { type FormatOptions, formatDate, formatNumber } from "@crm/core/format";
import type { AbDesign, AbStatus, AbTestSummary, AbVariantView } from "@crm/core/webforms/ab-model";
import { useEffect, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { messageOr } from "@/lib/api/client/message-or";
import { previewAbDesign } from "./ab-tests-api";

type Translate = ReturnType<typeof useUiTranslations>;

const TONES = {
  draft: "neutral",
  scheduled: "neutral",
  running: "success",
  paused: "warning",
  completed: "neutral",
  launched: "success",
} as const satisfies Record<AbStatus, string>;

export function AbStatusBadge({ status }: { status: AbStatus }) {
  const t = useUiTranslations();
  return <Badge variant={TONES[status]}>{t(`modules.webforms.abTests.status.${status}`)}</Badge>;
}

/** The original has its name from the language of whoever looks, the variants from their maker. */
export const versionName = (
  t: Translate,
  variant: Pick<AbVariantView, "position" | "name">,
): string => (variant.position === 0 ? t("modules.webforms.abTests.original") : variant.name);

export function endingText(t: Translate, test: AbTestSummary, format: FormatOptions): string {
  const { ending } = test;
  if (ending.kind === "date")
    return t("modules.webforms.abTests.endsOn", { date: formatDate(ending.on, format) });
  if (ending.kind === "visitors")
    return t("modules.webforms.abTests.endsAfterVisitors", {
      count: ending.count,
      number: formatNumber(ending.count, format),
    });
  return t(`modules.webforms.abTests.endsAfter.${ending.unit}`, { count: ending.count });
}

export function AbProblem({ test }: { test: AbTestSummary }) {
  const t = useUiTranslations();
  return test.problem ? (
    <Alert variant="warning">{t(`modules.webforms.abTests.problems.${test.problem}`)}</Alert>
  ) : null;
}

/** The page as visitors get it, in a frame that runs nothing and sends nothing. */
export function AbPreview({
  orgSlug,
  testId,
  name,
  design,
  onClose,
}: {
  orgSlug: string;
  testId: string;
  name: string;
  design: AbDesign;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [html, setHtml] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let open = true;
    previewAbDesign(orgSlug, testId, design)
      .then((page) => open && setHtml(page))
      .catch(
        (cause) => open && setError(messageOr(cause, t("modules.webforms.abTests.previewFailed"))),
      );
    return () => {
      open = false;
    };
  }, [orgSlug, testId, design, t]);
  const title = t("modules.webforms.abTests.previewOf", { name });
  return (
    <ModalOverlay
      isOpen
      isDismissable
      onOpenChange={(open) => !open && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="w-full max-w-2xl rounded-lg border border-border bg-surface p-6 shadow-lg outline-none">
        <AriaDialog className="flex flex-col gap-4 outline-none">
          <Heading slot="title" className="text-lg font-semibold text-text">
            {title}
          </Heading>
          {error ? (
            <Alert variant="danger">{error}</Alert>
          ) : html === undefined ? (
            <Spinner className="size-6" />
          ) : (
            <iframe
              title={title}
              srcDoc={html}
              sandbox=""
              className="h-[60vh] w-full rounded-md border border-border"
            />
          )}
          <div className="flex justify-end">
            <Button variant="secondary" onPress={onClose}>
              {t("common.actions.close")}
            </Button>
          </div>
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
