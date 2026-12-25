"use client";

import { isAppError } from "@crm/core/errors";
import type { ModuleApiName } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useMemo } from "react";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { macrosPath } from "@/lib/crm-paths";
import { createMacroPort, type MacroPort } from "./port";

export interface MacroPageProps {
  orgSlug: string;
  module: ModuleApiName;
  port?: MacroPort;
}

/** What the pages of the macros of one module share. */
export function useMacroPage({ orgSlug, module, port: given }: MacroPageProps) {
  const t = useUiTranslations();
  const router = useRouter();
  const port = useMemo(() => given ?? createMacroPort(orgSlug, module), [given, orgSlug, module]);
  const failed = t("macros.failed");
  const messageOf = useCallback(
    (failure: unknown) => (isAppError(failure) ? failure.message : failed),
    [failed],
  );
  const path = useCallback(
    (...segments: string[]) => macrosPath(orgSlug, module, ...segments),
    [orgSlug, module],
  );
  const go = useCallback((...segments: string[]) => router.push(path(...segments)), [router, path]);
  return { port, messageOf, path, go };
}

/** Way back and title on the left, the buttons of the page on the right, the content below. */
export function MacroPageFrame({
  title,
  back,
  actions,
  children,
}: {
  title: string;
  back?: { href: string; label: string };
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex min-h-full flex-col bg-bg text-md text-text">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-border bg-surface px-6 py-3">
        {back ? (
          <Link href={back.href} variant="recordNavigation" size="compact" aria-label={back.label}>
            <Icons.arrowLeft aria-hidden className="h-auto w-4" />
          </Link>
        ) : null}
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold text-text-strong">{title}</h1>
        <div className="flex gap-3">{actions}</div>
      </header>
      <div className="w-full max-w-5xl space-y-6 p-6">{children}</div>
    </section>
  );
}

/** One part of a macro on a card of its own. */
export function MacroCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 className="font-semibold text-text-strong">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
