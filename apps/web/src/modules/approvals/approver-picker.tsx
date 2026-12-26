"use client";

import { useState } from "react";
import { accessNames } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ApproverOptions, ProcessStep } from "./types";

type ApproverKind = ProcessStep["approvers"]["kind"];
type Choice = { id: string; name: string; detail?: string };

const SEARCH_FROM = 8;

/** Multiple choice of the users, roles or groups that decide a step. */
export function ApproverPicker({
  kind,
  refs,
  step,
  options,
  onChange,
}: {
  kind: Extract<ApproverKind, "users" | "roles" | "groups">;
  refs: readonly string[];
  step: number;
  options: ApproverOptions;
  onChange: (refs: string[]) => void;
}) {
  const t = useUiTranslations();
  const [query, setQuery] = useState("");
  const known: Choice[] =
    kind === "users"
      ? options.users.map((user) => ({ id: user.id, name: user.name, detail: user.email }))
      : kind === "groups"
        ? options.groups
        : [
            // The two built-in membership roles come before the organization's own roles.
            { id: "admin", name: t("approvals.form.adminRole") },
            { id: "member", name: t("approvals.form.memberRole") },
            ...accessNames(options.roles, t),
          ];
  // A chosen approver that no longer exists stays visible, so it can be removed.
  const missing = refs
    .filter((ref) => !known.some((choice) => choice.id === ref))
    .map((ref) => ({ id: ref, name: t("approvals.form.missingChoice", { id: ref }) }));
  const choices: Choice[] = [...missing, ...known];
  const needle = query.trim().toLocaleLowerCase();
  const visible = choices.filter(
    (choice) =>
      refs.includes(choice.id) ||
      `${choice.name} ${choice.detail ?? ""}`.toLocaleLowerCase().includes(needle),
  );
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-semibold text-text-muted">
        {t("approvals.form.choose", { count: step })}
      </legend>
      {choices.length > SEARCH_FROM && (
        <input
          type="search"
          aria-label={t("approvals.form.searchChoices", { count: step })}
          placeholder={t("approvals.search")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full rounded-md border border-control-border bg-surface px-3 py-1.5 text-md text-text"
        />
      )}
      {choices.length === 0 ? (
        <p className="text-sm text-text-muted">{t("approvals.form.noChoices")}</p>
      ) : (
        <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border bg-surface px-3 py-2">
          {visible.map((choice) => (
            <label key={choice.id} className="flex items-center gap-2 text-md text-text">
              <input
                type="checkbox"
                checked={refs.includes(choice.id)}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...refs, choice.id]
                      : refs.filter((ref) => ref !== choice.id),
                  )
                }
              />
              <span>{choice.name}</span>
              {choice.detail && <span className="text-text-muted">{choice.detail}</span>}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
