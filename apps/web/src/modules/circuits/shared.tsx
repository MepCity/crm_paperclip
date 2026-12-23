"use client";

import type { CircuitDefinition, CircuitRunStatus } from "@crm/core/circuits/model";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { readJson } from "./draft";

const CODES = [
  "required",
  "taken",
  "start",
  "repeated_name",
  "target",
  "function",
  "function_arguments",
  "function_admin",
  "circuit",
  "module",
  "otherwise",
  "case_target",
  "path_start",
  "path_shared",
  "too_large",
] as const;

/** What the server refused, by the state it is about. */
export function CircuitProblem({
  result,
  definition,
}: {
  result: Result<unknown> | null;
  /** As it was sent, for places such as `states.2`. */
  definition?: CircuitDefinition;
}) {
  const t = useUiTranslations();
  if (!result || result.ok) return null;
  const lines = Object.entries(result.fields).flatMap(([path, codes]) => {
    const [part, index] = path.split(".");
    const where =
      part === "states"
        ? definition?.states[Number(index)]?.name
        : path === "name"
          ? t("circuits.name")
          : path === "input"
            ? t("circuits.input")
            : undefined;
    return codes.map((code) => {
      const sentence = t(`circuits.problem.${CODES.find((known) => known === code) ?? "invalid"}`);
      return where ? `${where}: ${sentence}` : sentence;
    });
  });
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {lines.length ? (
        <>
          <p className="font-semibold">{t("circuits.problems")}</p>
          <ul className="list-disc pl-5">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : (
        (result.message ?? t("automation.library.error"))
      )}
    </div>
  );
}

export function RunBadge({ status }: { status: CircuitRunStatus }) {
  const t = useUiTranslations();
  return (
    <Badge
      variant={
        status === "done"
          ? "success"
          : status === "failed"
            ? "danger"
            : status === "running"
              ? "warning"
              : "neutral"
      }
      className="whitespace-nowrap"
    >
      {t(`circuits.runStatus.${status}`)}
    </Badge>
  );
}

export function CircuitTabs({ orgSlug, current }: { orgSlug: string; current: "list" | "runs" }) {
  const t = useUiTranslations();
  return (
    <nav aria-label={t("circuits.tabs")} className="flex gap-6 border-b border-border text-md">
      {(["list", "runs"] as const).map((tab) => (
        <Link
          key={tab}
          href={`/crm/${orgSlug}/settings/circuits${tab === "list" ? "" : "/runs"}`}
          aria-current={tab === current ? "page" : undefined}
          className={
            tab === current
              ? "border-b-2 border-primary pb-2 font-semibold text-text"
              : "pb-2 text-text-muted"
          }
        >
          {t(tab === "list" ? "circuits.title" : "circuits.runs")}
        </Link>
      ))}
    </nav>
  );
}

/** A value typed as JSON; only what can be read is handed on. */
export function JsonInput({
  label,
  value,
  rows = 4,
  onChange,
}: {
  label: string;
  value: unknown;
  rows?: number;
  /** Undefined while the text cannot be read. */
  onChange: (read: { value: unknown } | undefined) => void;
}) {
  const t = useUiTranslations();
  const [text, setText] = useState(() => JSON.stringify(value ?? null, null, 2));
  const bad = !readJson(text);
  return (
    <div className="space-y-1">
      <Labeled label={label}>
        <textarea
          className={`${controlClass} h-auto w-full py-2 font-mono text-sm`}
          rows={rows}
          spellCheck={false}
          aria-invalid={bad}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onChange(readJson(event.target.value));
          }}
        />
      </Labeled>
      {bad && (
        <p role="alert" className="text-sm text-danger">
          {t("circuits.badJson")}
        </p>
      )}
    </div>
  );
}

/** How long something took, in the largest units that say enough. */
export function useDuration() {
  const t = useUiTranslations();
  return (from: string, to: string | null): string => {
    if (!to) return "";
    const seconds = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
    if (seconds < 60) return t("circuits.took.seconds", { count: seconds });
    if (seconds < 3600) return t("circuits.took.minutes", { count: Math.round(seconds / 60) });
    if (seconds < 86_400) return t("circuits.took.hours", { count: Math.round(seconds / 3600) });
    return t("circuits.took.days", { count: Math.round(seconds / 86_400) });
  };
}
