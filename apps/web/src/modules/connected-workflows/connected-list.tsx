"use client";

import type { ListedConnected } from "@crm/core/automation";
import { CONNECTED_LIMITS, connectedStatus } from "@crm/core/automation/connected";
import { AUTOMATION_MODULES } from "@crm/core/automation/model";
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
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER, panelClass } from "@/modules/functions/shared";
import { createConnected, deleteConnected, setConnectedActive } from "./actions";
import { ConnectedProblem } from "./problem";

function CreateDialog({
  orgSlug,
  taken,
  onClose,
}: {
  orgSlug: string;
  /** Primary modules of other workflows. */
  taken: readonly string[];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES).filter((id) => !taken.includes(id));
  const [name, setName] = useState("");
  const [module, setModule] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  return (
    <DialogFrame title={t("connected.create")} onClose={onClose}>
      <form
        className="space-y-5"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const answer = await createConnected(orgSlug, { name, module, description }).catch(
            () => NO_ANSWER,
          );
          if (answer.ok)
            return router.push(`/crm/${orgSlug}/settings/connected-workflow/${answer.value.id}`);
          setBusy(false);
          setResult(answer);
        }}
      >
        <ConnectedProblem result={result} />
        <Labeled label={t("connected.name")}>
          <input
            required
            className={controlClass}
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <div className="space-y-1">
          <Choice
            label={t("connected.primary")}
            value={module}
            options={[
              { id: "", label: t("automation.chooseModule") },
              ...modules.map((id) => ({ id: id as string, label: display.getModulePlural(id) })),
            ]}
            onChange={setModule}
          />
          <p className="text-sm text-text-muted">{t("connected.primaryHint")}</p>
        </div>
        <Labeled label={t("connected.description")}>
          <textarea
            className={controlClass}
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
          <Button type="submit" isDisabled={busy || !module || !name.trim()}>
            {t("automation.next")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

export function ConnectedList({
  orgSlug,
  workflows,
  users,
}: {
  orgSlug: string;
  workflows: readonly ListedConnected[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [status, setStatus] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<ListedConnected | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const run = async (work: () => Promise<Result<unknown>>) => {
    setBusy(true);
    setResult(await work().catch(() => NO_ANSWER));
    setBusy(false);
    router.refresh();
  };
  const shown = workflows.filter((workflow) => !status || connectedStatus(workflow) === status);
  const full = workflows.length >= CONNECTED_LIMITS.workflows;
  return (
    <section aria-label={t("connected.title")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("connected.title")}</h2>
      <p className="text-md text-text-muted">{t("connected.intro")}</p>
      <ConnectedProblem result={result} />
      <div className="flex flex-wrap items-center gap-3">
        <Choice
          hideLabel
          label={t("connected.filterStatus")}
          value={status}
          options={[
            { id: "", label: t("connected.allStatuses") },
            ...(["active", "inactive", "draft"] as const).map((id) => ({
              id: id as string,
              label: t(`connected.status.${id}`),
            })),
          ]}
          onChange={setStatus}
        />
        <div className="grow" />
        {full && (
          <span className="text-sm text-text-muted">
            {t("connected.limit", { count: CONNECTED_LIMITS.workflows })}
          </span>
        )}
        <Button isDisabled={full} onPress={() => setCreating(true)}>
          {t("connected.create")}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("connected.name")}</TableHead>
            <TableHead>{t("connected.description")}</TableHead>
            <TableHead>{t("connected.primary")}</TableHead>
            <TableHead>{t("connected.groups")}</TableHead>
            <TableHead>{t("automation.modifiedBy")}</TableHead>
            <TableHead>{t("automation.status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("automation.delete")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={7} emptyMessage={t("connected.empty")}>
          {shown.map((workflow) => {
            const { id, name } = workflow;
            const state = connectedStatus(workflow);
            return (
              <TableRow key={id}>
                <TableCell>
                  <Link href={`/crm/${orgSlug}/settings/connected-workflow/${id}`}>{name}</Link>
                </TableCell>
                <TableCell>{workflow.description}</TableCell>
                <TableCell>{display.getModulePlural(workflow.module)}</TableCell>
                <TableCell>{workflow.groups}</TableCell>
                <TableCell>
                  {users.find((user) => user.id === workflow.updatedBy)?.name ??
                    t("automation.unknown")}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-3">
                    {state !== "draft" && (
                      <Switch
                        hideLabel
                        label={t("automation.activate", { name })}
                        isSelected={workflow.active}
                        isDisabled={busy}
                        onChange={(active) => run(() => setConnectedActive(orgSlug, id, active))}
                      />
                    )}
                    {t(`connected.status.${state}`)}
                  </div>
                </TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={busy}
                    aria-label={t("connected.deleteOf", { name })}
                    onPress={() => setDeleting(workflow)}
                  >
                    {t("automation.delete")}
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {creating && (
        <CreateDialog
          orgSlug={orgSlug}
          taken={workflows.map(({ module }) => module)}
          onClose={() => setCreating(false)}
        />
      )}
      <ConfirmDialog
        tone="danger"
        title={t("connected.deleteTitle")}
        message={t("connected.deleteText", { name: deleting?.name ?? "" })}
        confirmLabel={t("automation.delete")}
        cancelLabel={t("automation.cancel")}
        isOpen={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onConfirm={() => (deleting ? run(() => deleteConnected(orgSlug, deleting.id)) : undefined)}
      />
    </section>
  );
}
