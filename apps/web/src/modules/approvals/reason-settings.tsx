"use client";

import {
  MAX_KEPT_REASONS,
  MAX_REASON_NAME,
  MAX_REASONS,
  type RejectReasonList,
} from "@crm/core/approvals/reasons";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass } from "@/modules/automation-rules/controls";
import { panelClass } from "@/modules/functions/shared";
import { storeRejectReasons } from "./reason-actions";
import { useReasonName } from "./reason-name";
import { ReviewTabs } from "./review-tabs";

interface Line {
  key: string;
  /** Null until it is stored. */
  id: string | null;
  text: string;
  active: boolean;
}

/** The list a reviewer chooses from when a record is sent back. */
export function ReasonSettings({ orgSlug, list }: { orgSlug: string; list: RejectReasonList }) {
  const t = useUiTranslations();
  const router = useRouter();
  const nameOf = useReasonName();
  const stored = (): Line[] =>
    list.reasons.map((reason) => ({
      ...{ key: reason.id, id: reason.id, text: nameOf(reason), active: reason.active },
    }));
  const [lines, setLines] = useState(stored);
  const [added, setAdded] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only a newly stored list replaces what was typed.
  useEffect(() => setLines(stored()), [list.revision]);

  const change = (next: Line[]) => {
    setSaved(false);
    setProblem(null);
    setLines(next);
  };
  const edit = (key: string, values: Partial<Line>) =>
    change(lines.map((line) => (line.key === key ? { ...line, ...values } : line)));
  const move = (index: number, by: number) => {
    const next = [...lines];
    next.splice(index + by, 0, ...next.splice(index, 1));
    change(next);
  };
  const full = lines.filter(({ active }) => active).length >= MAX_REASONS;

  async function save() {
    const names = lines.map(({ text }) => text.trim().toLocaleLowerCase("tr"));
    // Ready reasons have no name of their own, so only here all names are known.
    if (new Set(names).size !== names.length) return setProblem(t("approvals.reasons.twice"));
    setBusy(true);
    const answer = await storeRejectReasons(orgSlug, {
      revision: list.revision,
      reasons: lines.map(({ id, text, active }) => {
        const old = list.reasons.find((reason) => reason.id === id);
        const same = old && text.trim() === nameOf(old);
        return { id, active, name: same ? old.name : text.trim() };
      }),
    }).catch(() => t("common.error"));
    setBusy(false);
    setProblem(answer);
    setSaved(answer === null);
    if (answer === null) router.refresh();
  }

  return (
    <section aria-label={t("approvals.reasons.title")} className={panelClass}>
      <ReviewTabs orgSlug={orgSlug} current="reasons" />
      <h2 className="text-xl font-semibold text-text">{t("approvals.reasons.title")}</h2>
      <p className="max-w-3xl text-md text-text-muted">{t("approvals.reasons.intro")}</p>
      <p className="max-w-3xl text-sm text-text-muted">
        {t("approvals.reasons.rule", { max: MAX_REASONS })}
      </p>
      <ol className="max-w-3xl space-y-2">
        {lines.map(({ key, text, active }, index) => {
          const name = text.trim() || t("approvals.reasons.new");
          return (
            <li key={key} className="flex flex-wrap items-center gap-2">
              <input
                className={`${controlClass} min-w-48 flex-1`}
                aria-label={t("approvals.reasons.name", { count: index + 1 })}
                maxLength={MAX_REASON_NAME}
                value={text}
                onChange={(event) => edit(key, { text: event.target.value })}
              />
              <Switch
                hideLabel
                label={t("approvals.reasons.active", { name })}
                isSelected={active}
                isDisabled={!active && full}
                onChange={(next) => edit(key, { active: next })}
              />
              <span className="w-16 text-sm text-text-muted">
                {t(active ? "approvals.reasons.open" : "approvals.reasons.closed")}
              </span>
              <Button
                variant="icon"
                isDisabled={index === 0}
                aria-label={t("approvals.reasons.up", { name })}
                onPress={() => move(index, -1)}
              >
                <Icons.chevronUp className="size-4" aria-hidden />
              </Button>
              <Button
                variant="icon"
                isDisabled={index === lines.length - 1}
                aria-label={t("approvals.reasons.down", { name })}
                onPress={() => move(index, 1)}
              >
                <Icons.chevronDown className="size-4" aria-hidden />
              </Button>
            </li>
          );
        })}
      </ol>
      {full && (
        <p className="text-sm text-text-muted">
          {t("approvals.reasons.full", { max: MAX_REASONS })}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-text">
          {t("approvals.reasons.saved")}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          variant="secondary"
          isDisabled={full || lines.length >= MAX_KEPT_REASONS}
          onPress={() => {
            setAdded(added + 1);
            change([...lines, { key: `new-${added}`, id: null, text: "", active: true }]);
          }}
        >
          {t("approvals.reasons.add")}
        </Button>
        <Button isDisabled={busy} onPress={() => void save()}>
          {t("approvals.reasons.save")}
        </Button>
      </div>
    </section>
  );
}
