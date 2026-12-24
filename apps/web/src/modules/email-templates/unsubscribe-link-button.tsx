"use client";

import { escapeHtml, unsubscribeToken } from "@crm/core/mail/merge";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import type { EmailTemplatesPort } from "./port";

/** Puts one of the organization's unsubscribe links where the writer is in the text. */
export function UnsubscribeLinkButton({
  port,
  isDisabled = false,
  onInsert,
}: {
  port: Pick<EmailTemplatesPort, "listUnsubscribeLinks">;
  isDisabled?: boolean;
  onInsert: (html: string) => void;
}) {
  const t = useUiTranslations();
  const button = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [links, setLinks] = useState<readonly { id: string; name: string }[] | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Button
        ref={button}
        variant="ghost"
        size="sm"
        isDisabled={isDisabled}
        onPress={() => {
          setIsOpen(true);
          setFailed(false);
          port.listUnsubscribeLinks().then(setLinks, () => setFailed(true));
        }}
      >
        {t("massMail.links.insert")}
      </Button>
      <Popover
        title={t("massMail.links.insertTitle")}
        triggerRef={button}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        placement="bottom start"
      >
        {failed ? (
          <p role="alert" className="text-sm text-danger">
            {t("massMail.links.insertFailed")}
          </p>
        ) : links ? (
          <ul className="max-h-72 min-w-56 overflow-auto">
            {links.map(({ id, name }) => (
              <li key={id}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start"
                  onPress={() => {
                    const href = unsubscribeToken(id === "default" ? null : id);
                    onInsert(
                      `<a href="${href}">${escapeHtml(t("massMail.links.linkText"))}</a>&nbsp;`,
                    );
                    setIsOpen(false);
                  }}
                >
                  {name || t("massMail.links.defaultName")}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Spinner />
        )}
      </Popover>
    </>
  );
}
