"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

export type AttachSource = "upload" | "documents" | "cloud" | "link";

export interface AttachSourceMenuProps {
  onAttach: (source: AttachSource) => void;
}

const SOURCES: { id: AttachSource; labelKey: MessageKey }[] = [
  { id: "upload", labelKey: "records.attachments.uploadFile" },
  { id: "documents", labelKey: "records.attachments.documents" },
  { id: "cloud", labelKey: "records.attachments.otherCloud" },
  { id: "link", labelKey: "records.attachments.link" },
];

export function AttachSourceMenu({ onAttach }: AttachSourceMenuProps) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const Chevron = open ? Icons.chevronUp : Icons.chevronDown;
  return (
    <MenuTrigger isOpen={open} onOpenChange={setOpen}>
      <Button
        variant="relatedAction"
        size="relatedAction"
        className="w-(--size-detail-attach-width) gap-1.5"
      >
        <span data-related-action-label>{t("records.attachments.attach")}</span>
        <Chevron aria-hidden data-chevron={open ? "up" : "down"} className="size-3 shrink-0" />
      </Button>
      <Menu
        aria-label={t("recordUi.attachments.attachSource")}
        placement="bottom start"
        onAction={(key) => onAttach(String(key) as AttachSource)}
      >
        {SOURCES.map((s) => (
          <MenuItem key={s.id} id={s.id}>
            {t(s.labelKey)}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
}
