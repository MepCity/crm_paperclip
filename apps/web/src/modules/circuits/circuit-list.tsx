"use client";

import type { ListedCircuit } from "@crm/core/circuits";
import { CIRCUIT_LIMITS, circuitStatus } from "@crm/core/circuits/model";
import { Activity, Blocks, Hammer } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, Moment, NO_ANSWER, panelClass } from "@/modules/functions/shared";
import { createCircuit, deleteCircuit, setCircuitActive } from "./actions";
import { pathOfUse } from "./draft";
import { CircuitProblem, CircuitTabs, RunBadge } from "./shared";

function CreateDialog({ orgSlug, onClose }: { orgSlug: string; onClose: () => void }) {
  const t = useUiTranslations();
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  return (
    <DialogFrame title={t("circuits.create")} onClose={onClose}>
      <form
        className="space-y-5"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const answer = await createCircuit(orgSlug, { name, description }).catch(() => NO_ANSWER);
          if (answer.ok) return router.push(`/crm/${orgSlug}/settings/circuits/${answer.value.id}`);
          setBusy(false);
          setResult(answer);
        }}
      >
        <CircuitProblem result={result} />
        <Labeled label={t("circuits.name")}>
          <input
            required
            className={controlClass}
            maxLength={CIRCUIT_LIMITS.name}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <Labeled label={t("circuits.description")}>
          <textarea
            className={`${controlClass} h-auto py-2`}
            rows={3}
            maxLength={1000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Labeled>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("automation.cancel")}
          </Button>
          <Button type="submit" isDisabled={busy || !name.trim()}>
            {t("automation.next")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

const CARDS = [
  ["integrate", Blocks],
  ["build", Hammer],
  ["monitor", Activity],
] as const;

function Welcome({ onStart }: { onStart: () => void }) {
  const t = useUiTranslations();
  return (
    <div className="mx-auto max-w-4xl space-y-8 py-10 text-center">
      <h2 className="text-2xl font-semibold text-text">{t("circuits.title")}</h2>
      <p className="text-md text-text-muted">{t("circuits.intro")}</p>
      <div className="grid gap-4 md:grid-cols-3">
        {CARDS.map(([id, Icon]) => (
          <div key={id} className="space-y-2 rounded-lg border border-border p-5">
            <Icon aria-hidden="true" className="mx-auto size-8 text-primary" />
            <h3 className="text-lg font-semibold text-text">{t(`circuits.card.${id}`)}</h3>
            <p className="text-sm text-text-muted">{t(`circuits.card.${id}Text`)}</p>
          </div>
        ))}
      </div>
      <Button onPress={onStart}>{t("circuits.begin")}</Button>
    </div>
  );
}

export function CircuitList({
  orgSlug,
  circuits,
  users,
}: {
  orgSlug: string;
  circuits: readonly ListedCircuit[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<ListedCircuit | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const settings = `/crm/${orgSlug}/settings`;
  const run = async (work: () => Promise<Result<unknown>>) => {
    setBusy(true);
    setResult(await work().catch(() => NO_ANSWER));
    setBusy(false);
    router.refresh();
  };
  const person = (id: string | null) =>
    users.find((user) => user.id === id)?.name ?? t("automation.unknown");
  return (
    <section aria-label={t("circuits.title")} className={panelClass}>
      {circuits.length ? (
        <>
          <h2 className="text-xl font-semibold text-text">{t("circuits.title")}</h2>
          <CircuitTabs orgSlug={orgSlug} current="list" />
          <p className="text-md text-text-muted">{t("circuits.about")}</p>
          <CircuitProblem result={result} />
          <div className="flex justify-end">
            <Button onPress={() => setCreating(true)}>{t("circuits.create")}</Button>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("circuits.name")}</TableHead>
                <TableHead>{t("circuits.description")}</TableHead>
                <TableHead>{t("circuits.usedIn")}</TableHead>
                <TableHead>{t("circuits.lastRun")}</TableHead>
                <TableHead>{t("circuits.runsAs")}</TableHead>
                <TableHead>{t("automation.status")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("automation.delete")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={7}>
              {circuits.map((circuit) => {
                const { id, name, uses, lastRun } = circuit;
                const status = circuitStatus(circuit);
                return (
                  <TableRow key={id}>
                    <TableCell>
                      <Link href={`${settings}/circuits/${id}`}>{name}</Link>
                    </TableCell>
                    <TableCell>{circuit.description}</TableCell>
                    <TableCell>
                      {uses.length ? (
                        <ul>
                          {uses.map((use) => (
                            <li key={`${use.kind}:${use.id}`}>
                              <span className="text-text-muted">
                                {t(`circuits.use.${use.kind}`)}:{" "}
                              </span>
                              <Link className="underline" href={`${settings}/${pathOfUse(use)}`}>
                                {use.name}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-text-muted">{t("automation.library.unused")}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {lastRun && (
                        <Link href={`${settings}/circuits/runs?circuit=${id}`}>
                          <Moment at={lastRun.at} />
                        </Link>
                      )}{" "}
                      {lastRun && <RunBadge status={lastRun.status} />}
                      {circuit.running > 0 && (
                        <span className="block text-sm text-text-muted">
                          {t("circuits.runningCount", { count: circuit.running })}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>{circuit.ownerId ? person(circuit.ownerId) : ""}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        {status !== "draft" && (
                          <Switch
                            hideLabel
                            label={t("automation.activate", { name })}
                            isSelected={circuit.active}
                            isDisabled={busy}
                            onChange={(active) => run(() => setCircuitActive(orgSlug, id, active))}
                          />
                        )}
                        {t(`circuits.status.${status}`)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        isDisabled={busy || uses.length > 0}
                        aria-label={t("circuits.deleteOf", { name })}
                        onPress={() => setDeleting(circuit)}
                      >
                        {t("automation.delete")}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </>
      ) : (
        <Welcome onStart={() => setCreating(true)} />
      )}
      {creating && <CreateDialog orgSlug={orgSlug} onClose={() => setCreating(false)} />}
      <ConfirmDialog
        tone="danger"
        title={t("circuits.deleteTitle")}
        message={t("circuits.deleteText", { name: deleting?.name ?? "" })}
        confirmLabel={t("automation.delete")}
        cancelLabel={t("automation.cancel")}
        isOpen={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onConfirm={() => (deleting ? run(() => deleteCircuit(orgSlug, deleting.id)) : undefined)}
      />
    </section>
  );
}
