"use client";

import type { KioskRow } from "@crm/core/kiosks";
import { type KioskUse, kioskStatus } from "@crm/core/kiosks/model";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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

/** Original schematic drawing of guided screens, a decision branch and an action step. */
function KioskStudioIllustration() {
  return (
    <svg
      width="280"
      height="200"
      viewBox="0 0 280 200"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="h-auto w-full max-w-[280px] shrink-0 select-none"
    >
      <rect
        x="8"
        y="8"
        width="264"
        height="184"
        rx="14"
        fill="var(--color-illustration-paper)"
        stroke="var(--color-illustration-line)"
        strokeWidth="1.5"
      />
      {/* Connecting flow lines */}
      <path
        d="M98 76 H124"
        stroke="var(--color-illustration-quiet)"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M150 56 V48 C150 44 153 42 157 42 H178"
        stroke="var(--color-illustration-quiet)"
        strokeWidth="1.75"
        strokeDasharray="4 3"
        strokeLinecap="round"
      />
      <path
        d="M150 96 V136 C150 140 153 142 157 142 H178"
        stroke="var(--color-illustration-quiet)"
        strokeWidth="1.75"
        strokeLinecap="round"
      />

      {/* First guided screen card */}
      <rect
        x="26"
        y="40"
        width="72"
        height="72"
        rx="8"
        fill="var(--color-surface)"
        stroke="var(--color-illustration-line)"
        strokeWidth="1.5"
      />
      <rect
        x="26"
        y="40"
        width="72"
        height="16"
        rx="8"
        fill="var(--color-primary)"
        fillOpacity="0.14"
      />
      <rect x="34" y="46" width="32" height="4" rx="2" fill="var(--color-primary)" />
      <rect x="34" y="64" width="56" height="8" rx="3" fill="var(--color-illustration-fill)" />
      <rect x="34" y="78" width="44" height="6" rx="3" fill="var(--color-illustration-fill)" />
      <rect x="64" y="94" width="26" height="10" rx="4" fill="var(--color-primary)" />

      {/* Decision diamond */}
      <path
        d="M150 54 L172 76 L150 98 L128 76 Z"
        fill="var(--color-surface)"
        stroke="var(--color-illustration-ink)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="150" cy="76" r="4" fill="var(--color-primary)" />

      {/* Upper action card (completed) */}
      <rect
        x="178"
        y="24"
        width="76"
        height="48"
        rx="8"
        fill="var(--color-surface)"
        stroke="var(--color-success)"
        strokeWidth="1.5"
      />
      <circle cx="196" cy="48" r="9" fill="var(--color-success)" fillOpacity="0.16" />
      <path
        d="M192 48 L195 51 L201 44"
        stroke="var(--color-success)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="211" y="41" width="33" height="5" rx="2.5" fill="var(--color-illustration-ink)" />
      <rect x="211" y="50" width="25" height="4" rx="2" fill="var(--color-illustration-quiet)" />

      {/* Lower follow-up screen card */}
      <rect
        x="178"
        y="112"
        width="76"
        height="58"
        rx="8"
        fill="var(--color-surface)"
        stroke="var(--color-illustration-line)"
        strokeWidth="1.5"
      />
      <rect x="188" y="124" width="44" height="5" rx="2.5" fill="var(--color-illustration-ink)" />
      <rect x="188" y="135" width="56" height="6" rx="3" fill="var(--color-illustration-fill)" />
      <rect x="188" y="146" width="38" height="6" rx="3" fill="var(--color-illustration-fill)" />
      <rect x="218" y="156" width="26" height="8" rx="4" fill="var(--color-success)" />
    </svg>
  );
}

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
  const createTriggerRef = useRef<HTMLButtonElement>(null);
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
    <CreateDialog
      orgSlug={orgSlug}
      initialModule={createFor}
      onClose={() => {
        setCreating(false);
        requestAnimationFrame(() => createTriggerRef.current?.focus());
      }}
    />
  );
  if (!kiosks.length)
    return (
      <section
        aria-label={t("kiosks.title")}
        className="flex min-h-[24rem] items-center justify-center rounded-lg border border-border bg-surface p-8 shadow-xs md:p-16"
      >
        <div className="flex w-full max-w-4xl flex-col items-center gap-8 md:flex-row md:items-center md:gap-12">
          <KioskStudioIllustration />
          <div className="flex max-w-xl flex-col items-start gap-4 text-left">
            <h2 className="text-2xl font-semibold text-text-strong">{t("kiosks.title")}</h2>
            <p className="text-md leading-relaxed text-text-muted">{t("kiosks.intro")}</p>
            <Button
              ref={createTriggerRef}
              className="bg-none! bg-success! text-success-text! data-hovered:bg-success-hover! data-pressed:bg-success-pressed!"
              onPress={() => setCreating(true)}
            >
              {t("kiosks.begin")}
            </Button>
          </div>
        </div>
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
        <Button ref={createTriggerRef} onPress={() => setCreating(true)}>
          {t("kiosks.create")}
        </Button>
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
