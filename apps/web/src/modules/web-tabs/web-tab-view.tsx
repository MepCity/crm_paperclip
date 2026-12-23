"use client";

import type { Framing } from "@crm/core/web-tabs";
import { useEffect, useState } from "react";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { askFraming } from "./actions";

/**
 * Another site inside our page. The frame's sandbox keeps it from our page, our session and our
 * address bar; the site learns neither where it is shown nor anything not in its own address.
 */
export function WebTabView({
  orgSlug,
  id,
  name,
  address,
  sandbox,
  mixed,
}: {
  orgSlug: string;
  id: string;
  name: string;
  address: string;
  sandbox: string;
  /** The browser refuses an http page inside our https one. */
  mixed: boolean;
}) {
  const t = useUiTranslations();
  const [framing, setFraming] = useState<Framing | null>(null);
  const { host } = new URL(address);
  useEffect(() => {
    if (mixed) return;
    let current = true;
    askFraming(orgSlug, id)
      .catch((): Framing => "unknown")
      .then((answer) => {
        if (current) setFraming(answer);
      });
    return () => {
      current = false;
    };
  }, [orgSlug, id, mixed]);

  const outside = (
    <Link href={address} target="_blank" rel="noopener noreferrer">
      {t("webTabs.openOutside")}
    </Link>
  );
  if (mixed || framing === "refused")
    return (
      <section
        role="alert"
        className="mx-auto mt-16 max-w-xl space-y-3 rounded-lg border border-border bg-surface p-8 text-center shadow-xs"
      >
        <h2 className="text-lg font-semibold text-text">{t("webTabs.refusedTitle")}</h2>
        <p className="text-md text-text-muted">
          {t(mixed ? "webTabs.mixed" : "webTabs.refused", { host })}
        </p>
        <p>{outside}</p>
      </section>
    );
  return (
    <section aria-label={name} className="flex h-[calc(100dvh-7rem)] flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-muted">
        <span>{t("webTabs.notOurs", { host })}</span>
        <span className="grow">{t("webTabs.blank")}</span>
        {outside}
      </div>
      {framing === null ? (
        <p role="status" className="text-md text-text-muted">
          {t("webTabs.checking")}
        </p>
      ) : (
        <iframe
          key={address}
          title={t("webTabs.frame", { name })}
          src={address}
          sandbox={sandbox}
          referrerPolicy="no-referrer"
          allow=""
          className="min-h-0 w-full grow rounded-md border border-border bg-white"
        />
      )}
    </section>
  );
}
