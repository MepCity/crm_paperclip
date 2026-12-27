"use client";

import type { ListedConnected } from "@crm/core/automation";
import { CONNECTED_LIMITS, connectedStatus } from "@crm/core/automation/connected";
import { AUTOMATION_MODULES } from "@crm/core/automation/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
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
import { HeaderFilter, PageHead, RowMenu } from "@/modules/automation-rules/list-parts";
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
  relations,
}: {
  orgSlug: string;
  workflows: readonly ListedConnected[];
  users: readonly Named[];
  /** Modules whose records can be connected to those of a module. */
  relations: readonly { module: string; related: readonly string[] }[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [status, setStatus] = useState("");
  const [creating, setCreating] = useState(false);
  const [showing, setShowing] = useState(false);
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
      <PageHead title={t("connected.title")} intro={t("connected.intro")} />
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button
          variant="ghost"
          className="text-primary-hover! font-normal! data-hovered:bg-transparent! data-hovered:underline"
          onPress={() => setShowing(true)}
        >
          {t("connected.showSetup")}
        </Button>
        <Button isDisabled={full} onPress={() => setCreating(true)}>
          {t("connected.create")}
        </Button>
      </div>
      <ConnectedProblem result={result} />
      {full && (
        <p className="text-sm text-text-muted">
          {t("connected.limit", { count: CONNECTED_LIMITS.workflows })}
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("connected.name")}</TableHead>
            <TableHead>{t("connected.description")}</TableHead>
            <TableHead>{t("connected.primary")}</TableHead>
            <TableHead>{t("automation.modifiedBy")}</TableHead>
            <TableHead>
              <HeaderFilter
                label={t("connected.filterStatus")}
                all={t("automation.status")}
                value={status}
                options={(["active", "inactive", "draft"] as const).map((id) => ({
                  id: id as string,
                  label: t(`connected.status.${id}`),
                }))}
                onChange={setStatus}
              />
            </TableHead>
            <TableHead>
              <span className="sr-only">{t("automation.delete")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={6} emptyMessage={t("connected.empty")}>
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
                  <RowMenu
                    name={name}
                    actions={[
                      {
                        id: "delete",
                        label: t("automation.delete"),
                        isDisabled: busy,
                        onAction: () => setDeleting(workflow),
                      },
                    ]}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {showing && (
        <DialogFrame title={t("connected.setupTitle")} onClose={() => setShowing(false)}>
          <p className="text-md text-text-muted">{t("connected.setupText")}</p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {relations.map(({ module, related }) => (
              <li key={module} className="space-y-2 rounded-md border border-border p-3">
                <h3 className="text-md font-semibold text-text">
                  {`${display.getModuleSingular(module)} (${related.length})`}
                </h3>
                <ul className="flex flex-wrap gap-1.5">
                  {related.map((id) => (
                    <li key={id}>
                      <Badge>{display.getModulePlural(id)}</Badge>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </DialogFrame>
      )}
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
