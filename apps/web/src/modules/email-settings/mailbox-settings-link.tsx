"use client";

import Link from "next/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { personalEmailSettingsPath } from "./port";

export function MailboxSettingsLink({ orgSlug }: { orgSlug?: string }) {
  const t = useUiTranslations();
  if (!orgSlug) return null;
  return (
    <Link className="text-primary underline" href={personalEmailSettingsPath(orgSlug)}>
      {t("modules.emailSettings.googleTitle")}
    </Link>
  );
}
