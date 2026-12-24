"use client";

import type { KioskRow } from "@crm/core/kiosks";
import { type KioskUse, kioskStatus } from "@crm/core/kiosks/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { copyKiosk, deleteKiosk, setKioskEnabled } from "./actions";
import { CreateDialog } from "./create-dialog";
import type { KioskResult, Named } from "./types";

export type ListedKiosk = Omit<KioskRow, "draft" | "published" | "uses"> & {
  published: boolean;
  uses: readonly KioskUse[];
};

export function KioskList({
  orgSlug,
  kiosks,
  members,
  createFor,
}: {
  orgSlug: string;
  kiosks: readonly ListedKiosk[];
  members: readonly Named[];
  /** Module whose record page asked for a new kiosk; opens the dialog at once. */
  createFor?: string;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [creating, setCreating] = useState(createFor !== undefined);
  const [deleting, setDeleting] = useState<ListedKiosk | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const base = `/crm/${orgSlug}/settings/kiosk`;

  async function run(work: () => Promise<KioskResult<unknown>>, done: string) {
    setBusy(true);
    setProblem(null);
    setMessage("");
    const result = await work().catch(
      (): KioskResult => ({ ok: false, message: t("common.error") }),
    );
    setBusy(false);
    if (!result.ok) {
      setProblem(result.message);
      return false;
    }
    setMessage(done);
    router.refresh();
    return true;
  }

  const dialog = creating && (
    <CreateDialog orgSlug={orgSlug} initialModule={createFor} onClose={() => setCreating(false)} />
  );
  if (!kiosks.length)
    return (
      <section
        aria-label={t("kiosks.title")}
        className="flex flex-col items-center gap-4 rounded-lg border border-border bg-surface p-16 text-center shadow-xs"
      >
        <h2 className="text-xl font-semibold text-text">{t("kiosks.title")}</h2>
        <p className="max-w-2xl text-md text-text-muted">{t("kiosks.intro")}</p>
        <Button onPress={() => setCreating(true)}>{t("kiosks.begin")}</Button>
        {dialog}
      </section>
    );
  return (
    <section
      aria-label={t("kiosks.title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-4">
        <div className="grow">
          <h2 className="text-xl font-semibold text-text">{t("kiosks.title")}</h2>
          <p className="text-md text-text-muted">{t("kiosks.intro")}</p>
        </div>
        <Button onPress={() => setCreating(true)}>{t("kiosks.create")}</Button>
      </div>
      {problem && !deleting && <Alert variant="danger">{problem}</Alert>}
      <p role="status" className="text-sm text-text">
        {message}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("kiosks.name")}</TableHead>
            <TableHead>{t("kiosks.description")}</TableHead>
            <TableHead>{t("kiosks.usedIn")}</TableHead>
            <TableHead>{t("kiosks.modifiedBy")}</TableHead>
            <TableHead>{t("kiosks.status")}</TableHead>
            <TableHead>{t("kiosks.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={6}>
          {kiosks.map((kiosk) => (
            <TableRow key={kiosk.id}>
              <TableCell>
                <Link href={`${base}/${kiosk.id}`}>{kiosk.name}</Link>
                <span className="block text-sm text-text-muted">{kiosk.apiName}</span>
              </TableCell>
              <TableCell>{kiosk.description}</TableCell>
              <TableCell>
                {kiosk.uses.length
                  ? kiosk.uses.map(({ kind, title }) => (
                      <span key={`${kind}:${title}`} className="block">
                        {t(`kiosks.use.${kind}`, { name: title })}
                      </span>
                    ))
                  : t("kiosks.nowhere")}
              </TableCell>
              <TableCell>
                {members.find(({ id }) => id === kiosk.updatedBy)?.name ?? t("kiosks.formerMember")}
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  {kiosk.published && (
                    <Switch
                      hideLabel
                      label={t("kiosks.switchNamed", { name: kiosk.name })}
                      isSelected={kiosk.enabled}
                      isDisabled={busy}
                      onChange={(enabled) =>
                        void run(
                          () => setKioskEnabled(orgSlug, kiosk.id, enabled),
                          t(enabled ? "kiosks.switchedOn" : "kiosks.switchedOff", {
                            name: kiosk.name,
                          }),
                        )
                      }
                    />
                  )}
                  {t(
                    `kiosks.statuses.${kioskStatus({ enabled: kiosk.enabled, published: (kiosk.published || null) as never })}`,
                  )}
                </div>
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-3">
                  <Link
                    href={`${base}/${kiosk.id}`}
                    aria-label={t("kiosks.editNamed", { name: kiosk.name })}
                  >
                    {t("common.actions.edit")}
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={busy}
                    aria-label={t("kiosks.copyNamed", { name: kiosk.name })}
                    onPress={() =>
                      void run(
                        () =>
                          copyKiosk(orgSlug, kiosk.id, t("kiosks.copyName", { name: kiosk.name })),
                        t("kiosks.copied", { name: kiosk.name }),
                      )
                    }
                  >
                    {t("kiosks.copy")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={busy}
                    aria-label={t("kiosks.deleteNamed", { name: kiosk.name })}
                    onPress={() => {
                      setProblem(null);
                      setDeleting(kiosk);
                    }}
                  >
                    {t("common.actions.delete")}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {dialog}
      {deleting && (
        <ConfirmDialog
          tone="danger"
          isOpen
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={t("kiosks.deleteTitle")}
          message={t("kiosks.deleteText", { name: deleting.name })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          errorMessage={problem}
          onConfirm={async () => {
            const done = await run(
              () => deleteKiosk(orgSlug, deleting.id),
              t("kiosks.deleted", { name: deleting.name }),
            );
            if (done) setDeleting(null);
          }}
        />
      )}
    </section>
  );
}
