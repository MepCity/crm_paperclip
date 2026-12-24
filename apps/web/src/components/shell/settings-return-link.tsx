"use client";

import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  forgetSettingsReturn,
  readSettingsReturn,
  type SettingsReturn,
} from "@/lib/settings-return";

/** Leads back to the record or list whose menu opened the settings; gone once they are left. */
export function SettingsReturnLink({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const [page, setPage] = useState<SettingsReturn | null>(null);
  useEffect(() => {
    setPage(readSettingsReturn(orgSlug));
    return () => {
      // Development mounts twice: only a real departure forgets the page.
      setTimeout(() => {
        if (!window.location.pathname.startsWith(`/crm/${encodeURIComponent(orgSlug)}/settings`))
          forgetSettingsReturn(orgSlug);
      });
    };
  }, [orgSlug]);
  if (!page) return null;
  return (
    <p className="mb-3">
      <Link href={page.href} className="inline-flex items-center gap-1.5">
        <ArrowLeft aria-hidden className="size-4" />
        {t("recordTools.page.backTo", { name: page.name })}
      </Link>
    </p>
  );
}
