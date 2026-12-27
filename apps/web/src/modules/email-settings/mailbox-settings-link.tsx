"use client";

import Link from "next/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { personalEmailSettingsPath } from "./port";

export function MailboxSettingsLink({ orgSlug, label }: { orgSlug?: string; label?: string }) {
  const t = useUiTranslations();
  if (!orgSlug) return null;
  return (
    <Link className="text-primary underline" href={personalEmailSettingsPath(orgSlug)}>
      {label ?? t("modules.emailSettings.googleTitle")}
    </Link>
  );
}
