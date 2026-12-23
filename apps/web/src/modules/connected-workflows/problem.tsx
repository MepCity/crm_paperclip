"use client";

import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { Result } from "@/modules/functions/result";

const OWN = [
  "no_trigger",
  "module",
  "missing_field",
  "primary_record",
  "current",
  "repeated",
  "too_many_creates",
  "too_many_updates",
  "too_many_notifications",
] as const;
const SHARED = [
  "required",
  "field",
  "value",
  "criteria",
  "email_template",
  "saved_action",
  "saved_kind",
  "function_admin",
  "taken",
] as const;

/** What stands in the way of a workflow, by the place it is at. */
export function ConnectedProblem({
  result,
  modules = [],
}: {
  result: Result<unknown> | null;
  /** The modules as they were sent, for places such as `modules.0.triggers.1`. */
  modules?: readonly string[];
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  if (!result || result.ok) return null;
  const where = (path: string) => {
    if (path === "name") return t("connected.name");
    if (path === "module") return t("connected.primary");
    const parts = path.split(".");
    return parts
      .flatMap((part, index) => {
        const count = Number(parts[index + 1]) + 1;
        if (Number.isNaN(count)) return [];
        const module = modules[count - 1];
        if (part === "modules") return module ? [display.getModulePlural(module)] : [];
        if (part === "triggers") return [t("connected.triggerNumber", { count })];
        if (part === "actions") return [t("automation.actionNumber", { count })];
        if (part === "others") return [t("connected.otherNumber", { count })];
        return part === "values" ? [t("connected.valueNumber", { count })] : [];
      })
      .join(", ");
  };
  const sentence = (code: string) => {
    const own = OWN.find((known) => known === code);
    if (own) return t(`connected.problem.${own}`);
    const shared = SHARED.find((known) => known === code);
    if (shared) return t(`automation.problem.${shared}`);
    return t(
      code.startsWith("pattern_") ? "automation.problem.pattern" : "automation.problem.invalid",
    );
  };
  const lines = Object.entries(result.fields).map(([path, codes]) =>
    [where(path), sentence(codes[0] ?? "")].filter(Boolean).join(": "),
  );
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {lines.length ? (
        <>
          <p className="font-semibold">{t("connected.problems")}</p>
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
