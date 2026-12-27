"use client";

import { formatDateTime, formatRelativeTime } from "@crm/core/format";
import type { FunctionRunStatus } from "@crm/core/functions/model";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { PageLinks } from "@/modules/automation-rules/list-parts";
import type { Failure, Result } from "./result";

/** The list of functions or schedules, and what failed. */
export function PageTabs({
  orgSlug,
  page,
  current,
}: {
  orgSlug: string;
  page: "functions" | "schedules";
  current: "list" | "gallery" | "analysis" | "failures" | "credits";
}) {
  const t = useUiTranslations();
  const schedules = page === "schedules";
  const base = `/crm/${orgSlug}/settings/${page}`;
  return (
    <PageLinks
      label={t(schedules ? "functions.schedule.tabs" : "functions.tabs")}
      current={current}
      look={schedules ? "segmented" : "tabs"}
      pages={(schedules
        ? (["list", "failures"] as const)
        : (["list", "gallery", "analysis", "failures", "credits"] as const)
      ).map((tab) => ({
        id: tab,
        href: tab === "list" ? base : `${base}/${tab}`,
        label: t(
          tab === "failures"
            ? "functions.failures"
            : tab !== "list"
              ? `functions.${tab}.title`
              : schedules
                ? "functions.schedule.title"
                : "functions.title",
        ),
      }))}
    />
  );
}

/** The one language functions are written in (ADR 0032); a name, so it is never translated. */
export const LANGUAGE = "JavaScript";

const PROBLEMS = [
  "required",
  "taken",
  "invalid",
  "too_long",
  "reserved",
  "duplicate",
  "type",
  "in_use",
  "syntax",
  "past",
  "no_run",
  "before_start",
  "picture",
  "recipient",
  "reenter",
] as const;

/** What the server refused; `place` names the part of the form a path is about. */
export function Refusal({
  result,
  place,
}: {
  result: Result<unknown> | null;
  place?: (path: string) => string | undefined;
}) {
  const t = useUiTranslations();
  if (!result || result.ok) return null;
  const lines = Object.entries(result.fields).flatMap(([path, codes]) => {
    const where = place?.(path);
    return codes.map((code) => {
      const sentence = t(
        `functions.problem.${PROBLEMS.find((known) => known === code) ?? "invalid"}`,
      );
      return where ? `${where}: ${sentence}` : sentence;
    });
  });
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {lines.length ? (
        <ul>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        (result.message ?? t("functions.error"))
      )}
    </div>
  );
}

/** What a server action answers when the connection fails. */
export const NO_ANSWER: Failure = { ok: false, message: null, fields: {} };

/** A moment as "in 3 hours", with the exact time on hover and for screen readers. */
export function Moment({ at }: { at: string }) {
  const format = useFormat();
  // The server and the browser would not agree on "now".
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const exact = formatDateTime(at, format);
  return (
    <time dateTime={at} title={exact}>
      {now ? formatRelativeTime(at, now, format) : exact}
    </time>
  );
}

export function RunStatus({ status }: { status: FunctionRunStatus }) {
  const t = useUiTranslations();
  return (
    <Badge
      variant={status === "done" ? "success" : status === "failed" ? "danger" : "neutral"}
      className="whitespace-nowrap"
    >
      {t(`functions.status.${status}`)}
    </Badge>
  );
}

export function DialogFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <TopAlignedModal
      isOpen
      isDismissable
      aria-labelledby={id}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(720px, 95vw)" }}
    >
      <div className="max-h-[85vh] space-y-5 overflow-y-auto p-8">
        <h2 id={id} className="text-xl font-semibold text-text">
          {title}
        </h2>
        {children}
      </div>
    </TopAlignedModal>
  );
}

export const panelClass =
  "min-h-screen space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs";
