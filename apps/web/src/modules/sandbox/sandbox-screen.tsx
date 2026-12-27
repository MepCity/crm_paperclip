"use client";

import { formatDateTime } from "@crm/core/format";
import type { Deployment, SandboxChoices } from "@crm/core/sandbox";
import { SANDBOX_LIMITS, type Sandbox } from "@crm/core/sandbox/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { IntroPage } from "@/components/ui/intro-page";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { SettingsIllustration } from "@/components/ui/settings-illustration";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import {
  changeSandbox,
  createSandbox,
  deleteSandbox,
  rebuildSandbox,
  type SandboxResult,
  setSandboxActive,
} from "./actions";
import { DeploymentHistory } from "./deployment-history";
import { SandboxDialog, useKindName } from "./sandbox-dialog";

const card = "rounded-lg border border-border bg-surface p-6 shadow-xs";
const QUESTIONS = {
  rebuild: {
    heading: "dataAdmin.sandbox.rebuildTitle",
    text: "dataAdmin.sandbox.rebuildText",
    confirm: "dataAdmin.sandbox.rebuild",
  },
  deactivate: {
    heading: "dataAdmin.sandbox.deactivateTitle",
    text: "dataAdmin.sandbox.deactivateText",
    confirm: "dataAdmin.sandbox.deactivate",
  },
  delete: {
    heading: "dataAdmin.sandbox.deleteTitle",
    text: "dataAdmin.sandbox.deleteText",
    confirm: "dataAdmin.sandbox.delete",
  },
} as const;
type Question = keyof typeof QUESTIONS;

export interface ListedSandbox extends Sandbox {
  changes: number;
}

export function SandboxScreen({
  orgSlug,
  userId,
  sandboxes,
  choices,
  members,
  names,
  history,
}: {
  orgSlug: string;
  userId: string;
  sandboxes: readonly ListedSandbox[];
  choices: SandboxChoices;
  members: readonly { id: string; name: string }[];
  names: Readonly<Record<string, string>>;
  history: readonly Deployment[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const kindName = useKindName();
  const [dialog, setDialog] = useState<"create" | ListedSandbox | null>(null);
  const [asked, setAsked] = useState<{ question: Question; sandbox: ListedSandbox } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const full = sandboxes.length >= SANDBOX_LIMITS.sandboxes;
  const nameOf = (id: string) => names[id] ?? t("dataAdmin.sandbox.formerUser");

  /** Either way the list shows what is there now. */
  async function change(work: Promise<SandboxResult>): Promise<SandboxResult> {
    const result = await work;
    router.refresh();
    return result;
  }
  async function act(work: () => Promise<SandboxResult>) {
    setBusy(true);
    setError(null);
    try {
      const result = await change(work());
      if (result.status === "error") setError(result.message);
    } catch {
      setError(t("common.error"));
    } finally {
      setBusy(false);
      setAsked(null);
    }
  }
  const confirm = ({ question, sandbox: { id } }: NonNullable<typeof asked>) =>
    act(() =>
      question === "rebuild"
        ? rebuildSandbox(orgSlug, id)
        : question === "delete"
          ? deleteSandbox(orgSlug, id)
          : setSandboxActive(orgSlug, id, false),
    );

  return (
    <div className="flex flex-col gap-6">
      <section className={sandboxes.length > 0 ? card : undefined}>
        {sandboxes.length > 0 && (
          <div className="mb-4 flex flex-wrap items-start gap-4">
            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="text-xl font-semibold text-text">{t("dataAdmin.sandbox.title")}</h2>
              <p className="max-w-4xl text-sm text-text">{t("dataAdmin.sandbox.intro")}</p>
              <p className="max-w-4xl text-sm text-text-muted">{t("dataAdmin.sandbox.quiet")}</p>
              {full && (
                <p className="text-sm text-text-muted">
                  {t("dataAdmin.sandbox.limit", { count: SANDBOX_LIMITS.sandboxes })}
                </p>
              )}
            </div>
            <Button isDisabled={full} onPress={() => setDialog("create")}>
              {t("dataAdmin.sandbox.create")}
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}
        {sandboxes.length === 0 ? (
          <IntroPage
            layout="settings"
            heading={t("dataAdmin.sandbox.title")}
            illustration={<SettingsIllustration kind="sandbox" />}
            text={
              <>
                {t("dataAdmin.sandbox.intro")}{" "}
                <Link href="#sandbox-deployment-history" className="text-primary-hover!">
                  {t("dataAdmin.sandbox.history")}
                </Link>
              </>
            }
          >
            <Button onPress={() => setDialog("create")}>{t("dataAdmin.sandbox.create")}</Button>
          </IntroPage>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("dataAdmin.sandbox.name")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.kind")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.changes")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.access")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.created")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.built")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.status")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("dataAdmin.sandbox.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sandboxes.map((sandbox) => (
                <TableRow key={sandbox.id}>
                  <TableCell>
                    <span className="block font-semibold">{sandbox.name}</span>
                    {sandbox.description && (
                      <span className="block text-text-muted">{sandbox.description}</span>
                    )}
                    {sandbox.active &&
                    sandbox.userIds.includes(userId) &&
                    !sandbox.pausedIds.includes(userId) ? (
                      <Link href={`/crm/${sandbox.slug}`}>{t("dataAdmin.sandbox.enter")}</Link>
                    ) : (
                      <span className="block text-text-muted">{`/crm/${sandbox.slug}`}</span>
                    )}
                  </TableCell>
                  <TableCell>{kindName(sandbox.kind)}</TableCell>
                  <TableCell>
                    <Link href={`/crm/${orgSlug}/settings/sandbox/${sandbox.id}`}>
                      {t("dataAdmin.sandbox.changesCount", { count: sandbox.changes })}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {sandbox.userIds.map(nameOf).join(", ") || "—"}
                    {sandbox.pausedIds.length > 0 && (
                      <span className="block text-warning">
                        {t("dataAdmin.sandbox.paused", {
                          names: sandbox.pausedIds.map(nameOf).join(", "),
                        })}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {formatDateTime(sandbox.createdAt, format)}
                    <span className="block text-text-muted">{nameOf(sandbox.createdBy)}</span>
                  </TableCell>
                  <TableCell>{formatDateTime(sandbox.builtAt, format)}</TableCell>
                  <TableCell>
                    {t(sandbox.active ? "dataAdmin.sandbox.active" : "dataAdmin.sandbox.inactive")}
                  </TableCell>
                  <TableCell>
                    <MenuTrigger>
                      <Button
                        variant="icon"
                        size="compact"
                        isDisabled={busy}
                        aria-label={t("dataAdmin.sandbox.more", { name: sandbox.name })}
                      >
                        <Icons.ellipsis className="size-4" aria-hidden />
                      </Button>
                      <Menu
                        onAction={(key) => {
                          setError(null);
                          if (key === "edit") setDialog(sandbox);
                          else if (key === "activate")
                            void act(() => setSandboxActive(orgSlug, sandbox.id, true));
                          else setAsked({ question: key as Question, sandbox });
                        }}
                      >
                        <MenuItem id="edit">{t("dataAdmin.sandbox.edit")}</MenuItem>
                        <MenuItem id="rebuild">{t("dataAdmin.sandbox.rebuild")}</MenuItem>
                        {sandbox.active ? (
                          <MenuItem id="deactivate">{t("dataAdmin.sandbox.deactivate")}</MenuItem>
                        ) : (
                          <MenuItem id="activate">{t("dataAdmin.sandbox.activate")}</MenuItem>
                        )}
                        <MenuItem id="delete" variant="danger">
                          {t("dataAdmin.sandbox.delete")}
                        </MenuItem>
                      </Menu>
                    </MenuTrigger>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
      <DeploymentHistory id="sandbox-deployment-history" history={history} nameOf={nameOf} />
      {dialog && (
        <SandboxDialog
          orgSlug={orgSlug}
          sandbox={dialog === "create" ? null : dialog}
          choices={choices}
          users={members}
          onCreate={(input) => change(createSandbox(orgSlug, input))}
          onChange={(input) =>
            dialog === "create"
              ? Promise.reject(new Error("There is nothing to change yet."))
              : change(changeSandbox(orgSlug, dialog.id, dialog.revision, input))
          }
          onClose={() => setDialog(null)}
        />
      )}
      {asked && (
        <ConfirmDialog
          isOpen
          tone={asked.question === "deactivate" ? "default" : "danger"}
          onOpenChange={(open) => !open && !busy && setAsked(null)}
          title={t(QUESTIONS[asked.question].heading, { name: asked.sandbox.name })}
          message={t(QUESTIONS[asked.question].text)}
          confirmLabel={t(QUESTIONS[asked.question].confirm)}
          cancelLabel={t("dataAdmin.sandbox.cancel")}
          onConfirm={() => confirm(asked)}
        />
      )}
    </div>
  );
}
