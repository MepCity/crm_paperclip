"use client";

import type { PreferredMember, TeamRole } from "@crm/core/records/deal-team";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  emptyMember,
  type MemberDraft,
  MemberFields,
  type Person,
} from "@/components/records/deal-team/member-fields";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { Problems } from "@/modules/scoring-rules/problems";

const NO_SPLITS = { revenue: false, overlay: false };

/** The people somebody often sells with, in their personal settings. */
export function PreferredTeam({
  members,
  roles,
  people,
  save,
}: {
  members: readonly PreferredMember[];
  roles: readonly TeamRole[];
  /** Everybody else in the organization. */
  people: readonly Person[];
  save: (members: readonly PreferredMember[]) => Promise<ActionState>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [rows, setRows] = useState<readonly { key: number; draft: MemberDraft }[]>(
    members.map((member, key) => ({ key, draft: { ...emptyMember, ...member } })),
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionState | null>(null);
  const change = (next: typeof rows) => {
    setResult(null);
    setRows(next);
  };

  async function submit(next: typeof rows) {
    setBusy(true);
    setResult(null);
    const outcome = await save(
      next.map(({ draft: { user, role, access } }) => ({ user, role, access })),
    ).catch((): ActionState => ({ status: "error", message: t("common.error") }));
    setBusy(false);
    setResult(outcome);
    if (outcome.status === "success") router.refresh();
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("dealTeams.personal.help")}</p>
      {rows.length === 0 && <p className="text-md">{t("dealTeams.personal.none")}</p>}
      {rows.map(({ key, draft }, index) => (
        <div key={key} className="max-w-xl space-y-2 border-b border-border pb-4">
          <MemberFields
            number={index + 1}
            draft={draft}
            people={people.filter(
              ({ id }) => id === draft.user || !rows.some((row) => row.draft.user === id),
            )}
            roles={roles}
            splits={NO_SPLITS}
            isDisabled={busy}
            onChange={(next) =>
              change(rows.map((row) => (row.key === key ? { key, draft: next } : row)))
            }
          />
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("dealTeams.card.removeRow", { number: index + 1 })}
            isDisabled={busy}
            onPress={() => change(rows.filter((row) => row.key !== key))}
          >
            {t("dealTeams.card.remove")}
          </Button>
        </div>
      ))}
      <Problems
        state={result}
        place={(path) => {
          const index = /^(\d+)\./.exec(path)?.[1];
          return index === undefined
            ? undefined
            : t("dealTeams.card.userOf", { number: Number(index) + 1 });
        }}
      />
      {result?.status === "success" && <p role="status">{t("dealTeams.saved")}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          isDisabled={busy || rows.length >= people.length}
          onPress={() =>
            change([
              ...rows,
              { key: Math.max(-1, ...rows.map(({ key }) => key)) + 1, draft: emptyMember },
            ])
          }
        >
          {t("dealTeams.card.add")}
        </Button>
        <Button
          size="sm"
          isDisabled={busy || rows.some(({ draft }) => !draft.user || !draft.role)}
          onPress={() => void submit(rows)}
        >
          {t(busy ? "dealTeams.saving" : "dealTeams.save")}
        </Button>
        {members.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            isDisabled={busy}
            onPress={() => {
              setRows([]);
              void submit([]);
            }}
          >
            {t("dealTeams.personal.clear")}
          </Button>
        )}
      </div>
    </div>
  );
}
