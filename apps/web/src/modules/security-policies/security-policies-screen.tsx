"use client";

import { formatDateTime } from "@crm/core/format";
import {
  type Assignee,
  type AssigneeKind,
  type PolicyRules,
  presetOf,
  type SecurityPolicy,
} from "@crm/core/security/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { useFormat } from "@/lib/format-context";
import { deletePolicyAction, orderPoliciesAction } from "./actions";
import { PolicyEditor } from "./policy-editor";

export type Named = { id: string; name: string };
export type Choices = Record<AssigneeKind, readonly Named[]>;
type Translate = ReturnType<typeof useUiTranslations>;

export const assigneeName = ({ kind, id }: Assignee, choices: Choices, t: Translate) =>
  `${t(`security.policies.kind.${kind}`)}: ${
    choices[kind].find((choice) => choice.id === id)?.name ?? t("security.policies.gone")
  }`;

function summary({ password, secondFactor, addresses, session }: PolicyRules, t: Translate) {
  const lines: string[] = [];
  if (password) {
    const strength = t(`security.policies.presets.${presetOf(password)}`);
    lines.push(
      password.maxAgeDays
        ? t("security.policies.summary.passwordAge", { strength, days: password.maxAgeDays })
        : t("security.policies.summary.password", { strength }),
    );
  }
  if (secondFactor)
    lines.push(
      t(
        secondFactor.required
          ? "security.policies.summary.secondFactorOn"
          : "security.policies.summary.secondFactorOff",
      ),
    );
  if (addresses) lines.push(t("security.policies.summary.addresses", { count: addresses.length }));
  if (session) {
    const { maxDays, idleMinutes, maxSessions } = session;
    if (maxDays) lines.push(t("security.policies.summary.days", { count: maxDays }));
    if (idleMinutes) lines.push(t("security.policies.summary.idle", { count: idleMinutes }));
    if (maxSessions) lines.push(t("security.policies.summary.sessions", { count: maxSessions }));
    if (!maxDays && !idleMinutes && !maxSessions)
      lines.push(t("security.policies.summary.sessionFree"));
  }
  return lines;
}

export function SecurityPoliciesScreen({
  orgSlug,
  policies,
  address,
  choices,
}: {
  orgSlug: string;
  policies: readonly SecurityPolicy[];
  /** Where the viewer comes from, as far as the server can tell. */
  address: string | null;
  choices: Choices;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [editing, setEditing] = useState<SecurityPolicy | "new" | "default" | null>(null);
  const [deleting, setDeleting] = useState<SecurityPolicy | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const own = policies.filter(({ position }) => position !== null);
  const standard = policies.find(({ position }) => position === null);

  async function run(work: Promise<ActionState>): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    const result = await work.catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    if (result.status === "error") setProblem(result.message);
    router.refresh();
    return result.status !== "error";
  }
  const move = (index: number, by: number) => {
    const ids = own.map(({ id }) => id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id as string);
    void run(orderPoliciesAction(orgSlug, ids));
  };

  if (editing)
    return (
      <PolicyEditor
        orgSlug={orgSlug}
        policy={editing === "default" ? (standard ?? null) : editing === "new" ? null : editing}
        isDefault={editing === "default"}
        address={address}
        choices={choices}
        onClose={(saved) => {
          setEditing(null);
          setProblem(null);
          if (saved) router.refresh();
        }}
      />
    );

  const row = (policy: SecurityPolicy | undefined, index: number) => {
    const isDefault = index === own.length;
    const name = isDefault ? t("security.policies.default") : (policy?.name ?? "");
    const lines = policy ? summary(policy.rules, t) : [];
    return (
      <TableRow key={policy?.id ?? "default"}>
        <TableCell>
          <span className="font-semibold">{name}</span>
          {policy?.description ? (
            <span className="block text-text-muted">{policy.description}</span>
          ) : null}
        </TableCell>
        <TableCell>
          {isDefault
            ? t("security.policies.defaultFor")
            : policy?.assignees.map((one) => assigneeName(one, choices, t)).join(", ") ||
              t("security.policies.nobody")}
        </TableCell>
        <TableCell>
          {lines.length ? (
            <ul>
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            t("security.policies.noRules")
          )}
        </TableCell>
        <TableCell>
          {policy ? (
            <>
              {formatDateTime(policy.updatedAt, format)}
              <span className="block text-text-muted">{policy.updatedByName}</span>
            </>
          ) : (
            "—"
          )}
        </TableCell>
        <TableCell>
          <div className="flex flex-wrap items-center gap-1">
            {!isDefault && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("security.policies.up", { name })}
                  isDisabled={busy || index === 0}
                  onPress={() => move(index, -1)}
                >
                  ↑
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("security.policies.down", { name })}
                  isDisabled={busy || index === own.length - 1}
                  onPress={() => move(index, 1)}
                >
                  ↓
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("security.policies.editNamed", { name })}
              onPress={() => setEditing(isDefault || !policy ? "default" : policy)}
            >
              {t("common.actions.edit")}
            </Button>
            {!isDefault && policy && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("security.policies.deleteNamed", { name })}
                onPress={() => {
                  setProblem(null);
                  setDeleting(policy);
                }}
              >
                {t("common.actions.delete")}
              </Button>
            )}
          </div>
        </TableCell>
      </TableRow>
    );
  };

  return (
    <section
      aria-label={t("security.policies.title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-4">
        <h2 className="grow text-xl font-semibold text-text">{t("security.policies.title")}</h2>
        <Button onPress={() => setEditing("new")}>{t("security.policies.new")}</Button>
      </div>
      <p className="text-md text-text-muted">{t("security.policies.intro")}</p>
      <p className="text-sm text-text-muted">{t("security.policies.shared")}</p>
      {problem && !deleting && <Alert variant="danger">{problem}</Alert>}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("security.policies.name")}</TableHead>
            <TableHead>{t("security.policies.for")}</TableHead>
            <TableHead>{t("security.policies.parts")}</TableHead>
            <TableHead>{t("security.policies.modified")}</TableHead>
            <TableHead>{t("security.policies.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage="">
          {[...own.map(row), row(standard, own.length)]}
        </TableBody>
      </Table>
      <p className="text-sm text-text-muted">{t("security.policies.notHere")}</p>
      {deleting && (
        <ConfirmDialog
          tone="danger"
          isOpen
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={t("security.policies.deleteTitle")}
          message={t("security.policies.deleteText", { name: deleting.name })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          errorMessage={problem}
          onConfirm={async () => {
            if (await run(deletePolicyAction(orgSlug, deleting.id))) setDeleting(null);
          }}
        />
      )}
    </section>
  );
}
