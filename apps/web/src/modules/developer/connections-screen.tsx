"use client";

import {
  CONNECTION_KINDS,
  CONNECTION_LIMITS,
  type Connection,
  type ConnectionKind,
} from "@crm/core/connections/model";
import { formatDateTime } from "@crm/core/format";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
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
import { useFormat } from "@/lib/format-context";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { PageHead, RowMenu } from "@/modules/automation-rules/list-parts";
import type { Named } from "@/modules/automation-rules/types";
import { apiNameOf } from "@/modules/functions/details-dialog";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, Moment, NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import {
  loadConnectionUses,
  removeConnection,
  saveConnection,
  testConnection,
} from "./connection-actions";
import { Uses } from "./uses";

/** Shown with the reason; they need an application registered with the service. */
const UNAVAILABLE = ["oauth", "ready"] as const;

const EXAMPLE =
  'crm.invokeUrl({ connection: "Api_Name", url: "https://…", type: "GET", parameters: {} })';
const HOST_EXAMPLE = "api.example.com";

type Open =
  | { kind: "edit"; connection?: Connection }
  | { kind: "test"; connection: Connection }
  | { kind: "delete"; connection: Connection }
  | null;

/** Places of the reference; one without connections of ours is not available. */
function SideGroup({
  label,
  items,
}: {
  label: string;
  items: readonly { id: string; label: string; current?: boolean }[];
}) {
  const t = useUiTranslations();
  return (
    <section aria-label={label} className="space-y-1">
      <h3 className="text-xs font-semibold text-text-muted uppercase">{label}</h3>
      <ul className="text-md">
        {items.map((item) => (
          <li
            key={item.id}
            aria-current={item.current ? "page" : undefined}
            title={item.current ? undefined : t("common.laterModuleReason")}
            className={`rounded-md px-3 py-1.5 ${
              item.current ? "bg-surface-hover font-semibold text-text" : "text-text-muted"
            }`}
          >
            {item.label}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ConnectionsScreen({
  orgSlug,
  connections,
  users,
  ready,
}: {
  orgSlug: string;
  connections: readonly Connection[];
  users: readonly Named[];
  /** Whether the server has a key to seal secrets with. */
  ready: boolean;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [query, setQuery] = useState("");
  const wanted = searchKey(query.trim());
  const shown = connections.filter(
    (item) =>
      !wanted ||
      [item.name, item.apiName, item.description].some((text) => searchKey(text).includes(wanted)),
  );
  const [open, setOpen] = useState<Open>(null);
  const [result, setResult] = useState<Result<null> | null>(null);
  return (
    <section aria-label={t("developer.connections.title")} className={panelClass}>
      <PageHead title={t("developer.connections.title")} intro={t("developer.connections.intro")} />
      {!ready && (
        <p role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
          {t("developer.connections.notReady")}
        </p>
      )}
      <Refusal result={result} />
      <div className="flex flex-wrap items-start gap-6">
        <div className="w-52 space-y-4">
          <SideGroup
            label={t("developer.connections.title")}
            items={[
              {
                id: "mine",
                label: t("developer.connections.places.mine", { count: connections.length }),
                current: true,
              },
              { id: "shared", label: t("developer.connections.places.shared") },
              { id: "system", label: t("developer.connections.places.system") },
            ]}
          />
          <SideGroup
            label={t("developer.connections.services")}
            items={[
              { id: "default", label: t("developer.connections.places.default") },
              { id: "custom", label: t("developer.connections.places.custom") },
            ]}
          />
        </div>
        <div className="min-w-0 flex-1 basis-96 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="search"
              aria-label={t("developer.common.search")}
              placeholder={t("developer.common.search")}
              className={`${controlClass} max-w-xs`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="grow" />
            <Button onPress={() => setOpen({ kind: "edit" })}>
              {t("developer.connections.create")}
            </Button>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("developer.common.name")}</TableHead>
                <TableHead>{t("developer.connections.linkName")}</TableHead>
                <TableHead>{t("developer.connections.signIn")}</TableHead>
                <TableHead>{t("developer.connections.hosts")}</TableHead>
                <TableHead>{t("developer.connections.lastUse")}</TableHead>
                <TableHead>{t("developer.common.modified")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("developer.common.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody
              columnCount={7}
              emptyMessage={t(
                connections.length
                  ? "developer.connections.noMatch"
                  : "developer.connections.empty",
              )}
            >
              {shown.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    {item.name}{" "}
                    {!item.active && <Badge>{t("developer.connections.inactive")}</Badge>}
                    {item.description && (
                      <span className="block max-w-md truncate text-sm text-text-muted">
                        {item.description}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <span className="font-mono">{item.apiName}</span>
                  </TableCell>
                  <TableCell>{t(`developer.connections.kinds.${item.kind}`)}</TableCell>
                  <TableCell>
                    {item.hosts.map((host) => (
                      <span key={host} className="block font-mono text-sm">
                        {host}
                      </span>
                    ))}
                  </TableCell>
                  <TableCell>
                    {item.lastUsedAt ? (
                      <>
                        <Moment at={item.lastUsedAt} />
                        <span className="block text-sm text-text-muted">
                          {item.lastStatus === null
                            ? t("developer.connections.noAnswer")
                            : t("developer.connections.status", {
                                status: String(item.lastStatus),
                              })}
                        </span>
                      </>
                    ) : (
                      t("developer.connections.never")
                    )}
                  </TableCell>
                  <TableCell>
                    {users.find(({ id }) => id === item.updatedBy)?.name ??
                      t("developer.common.unknown")}
                    <span className="block text-sm text-text-muted">
                      {formatDateTime(item.updatedAt, format)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <RowMenu
                      name={item.name}
                      actions={[
                        {
                          id: "test",
                          label: t("developer.connections.test"),
                          isDisabled: !item.active,
                          onAction: () => setOpen({ kind: "test", connection: item }),
                        },
                        {
                          id: "edit",
                          label: t("developer.common.edit"),
                          onAction: () => setOpen({ kind: "edit", connection: item }),
                        },
                        {
                          id: "delete",
                          label: t("developer.common.delete"),
                          onAction: () => setOpen({ kind: "delete", connection: item }),
                        },
                      ]}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
      {open?.kind === "edit" && (
        <ConnectionDialog
          orgSlug={orgSlug}
          existing={open.connection}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            setResult(null);
            router.refresh();
          }}
        />
      )}
      {open?.kind === "test" && (
        <TestDialog
          orgSlug={orgSlug}
          connection={open.connection}
          onClose={() => {
            setOpen(null);
            router.refresh();
          }}
        />
      )}
      {open?.kind === "delete" && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("developer.connections.deleteTitle")}
          message={t("developer.connections.deleteText", { name: open.connection.name })}
          details={
            <Uses orgSlug={orgSlug} load={() => loadConnectionUses(orgSlug, open.connection.id)} />
          }
          confirmLabel={t("developer.common.delete")}
          cancelLabel={t("developer.common.cancel")}
          onOpenChange={(shown) => {
            if (!shown) setOpen(null);
          }}
          onConfirm={async () => {
            const outcome = await removeConnection(orgSlug, open.connection.id).catch(
              () => NO_ANSWER,
            );
            setResult(outcome);
            if (outcome.ok) router.refresh();
          }}
        />
      )}
    </section>
  );
}

const SECRET_LABEL = {
  api_key: "developer.connections.key",
  basic: "developer.connections.password",
  bearer: "developer.connections.token",
} as const;

function ConnectionDialog({
  orgSlug,
  existing,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  existing?: Connection;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState({
    name: existing?.name ?? "",
    apiName: existing?.apiName ?? "",
    description: existing?.description ?? "",
    kind: existing?.kind ?? ("api_key" as ConnectionKind),
    placement: existing?.placement ?? ("header" as const),
    keyName: existing?.keyName ?? "",
    userName: existing?.userName ?? "",
    active: existing?.active ?? true,
  });
  const [hosts, setHosts] = useState((existing?.hosts ?? []).join("\n"));
  const [secret, setSecret] = useState("");
  const [named, setNamed] = useState(existing !== undefined);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<Connection> | null>(null);
  const change = (next: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...next }));
  const secretLabel = draft.kind === "none" ? null : t(SECRET_LABEL[draft.kind]);
  const place = (path: string) =>
    ({
      name: t("developer.common.name"),
      apiName: t("developer.connections.linkName"),
      hosts: t("developer.connections.hosts"),
      keyName: t("developer.connections.keyName"),
      userName: t("developer.connections.userName"),
      secret: secretLabel ?? undefined,
    })[path.split(".")[0] ?? ""];
  return (
    <DialogFrame
      title={t(existing ? "developer.connections.editTitle" : "developer.connections.create")}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        autoComplete="off"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const saved = await saveConnection(
            orgSlug,
            { ...draft, hosts: hosts.split(/[\s,;]+/).filter(Boolean), secret },
            existing,
          ).catch(() => NO_ANSWER);
          setBusy(false);
          setResult(saved);
          if (saved.ok) onSaved();
        }}
      >
        <Refusal result={result} place={place} />
        <Labeled label={t("developer.common.name")}>
          <input
            required
            className={controlClass}
            maxLength={100}
            value={draft.name}
            onChange={({ target: { value } }) =>
              change({ name: value, ...(named ? {} : { apiName: apiNameOf(value) }) })
            }
          />
        </Labeled>
        <Labeled label={t("developer.connections.linkName")}>
          <input
            required
            className={`${controlClass} font-mono`}
            maxLength={50}
            value={draft.apiName}
            onChange={(event) => {
              setNamed(true);
              change({ apiName: event.target.value });
            }}
          />
        </Labeled>
        {existing && (
          <Uses orgSlug={orgSlug} load={() => loadConnectionUses(orgSlug, existing.id)} />
        )}
        <Labeled label={t("developer.common.description")}>
          <input
            className={controlClass}
            maxLength={1000}
            value={draft.description}
            onChange={(event) => change({ description: event.target.value })}
          />
        </Labeled>
        <Labeled label={t("developer.connections.hosts")}>
          <textarea
            required
            className={`${controlClass} font-mono`}
            rows={2}
            placeholder={HOST_EXAMPLE}
            value={hosts}
            onChange={(event) => setHosts(event.target.value)}
          />
        </Labeled>
        <p className="text-sm text-text-muted">
          {t("developer.connections.hostsHint", { max: CONNECTION_LIMITS.hosts })}
        </p>
        <Labeled label={t("developer.connections.signIn")}>
          <select
            className={controlClass}
            value={draft.kind}
            onChange={(event) => change({ kind: event.target.value as ConnectionKind })}
          >
            {CONNECTION_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`developer.connections.kinds.${kind}`)}
              </option>
            ))}
            {UNAVAILABLE.map((kind) => (
              <option key={kind} disabled value={kind}>
                {t(`developer.connections.unavailable.${kind}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <p className="text-sm text-text-muted">{t("developer.connections.unavailableHint")}</p>
        {draft.kind === "api_key" && (
          <div className="flex flex-wrap gap-3">
            <Choice
              label={t("developer.connections.placement")}
              value={draft.placement}
              options={(["header", "query"] as const).map((id) => ({
                id,
                label: t(`developer.connections.placements.${id}`),
              }))}
              onChange={(placement) => change({ placement })}
            />
            <Labeled label={t("developer.connections.keyName")}>
              <input
                required
                className={`${controlClass} font-mono`}
                maxLength={100}
                placeholder={draft.placement === "header" ? "X-Api-Key" : "api_key"}
                value={draft.keyName}
                onChange={(event) => change({ keyName: event.target.value })}
              />
            </Labeled>
          </div>
        )}
        {draft.kind === "basic" && (
          <Labeled label={t("developer.connections.userName")}>
            <input
              required
              className={controlClass}
              maxLength={255}
              autoComplete="off"
              value={draft.userName}
              onChange={(event) => change({ userName: event.target.value })}
            />
          </Labeled>
        )}
        {secretLabel && (
          <div>
            <Labeled label={secretLabel}>
              <input
                type="password"
                required={existing === undefined || existing.kind !== draft.kind}
                className={controlClass}
                autoComplete="new-password"
                maxLength={5000}
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
              />
            </Labeled>
            <p className="mt-1 text-sm text-text-muted">
              {t(
                existing && existing.kind === draft.kind
                  ? "developer.connections.secretKept"
                  : "developer.connections.secretHint",
              )}
            </p>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm text-text">
          <input
            type="checkbox"
            checked={draft.active}
            onChange={(event) => change({ active: event.target.checked })}
          />
          {t("developer.connections.active")}
        </label>
        <section aria-label={t("developer.connections.rules")} className="space-y-2 text-sm">
          <h3 className="text-md font-semibold text-text">{t("developer.connections.rules")}</h3>
          <p className="max-w-3xl text-text-muted">
            {t("developer.connections.rulesText", {
              seconds: CONNECTION_LIMITS.milliseconds / 1000,
              size: CONNECTION_LIMITS.answerBytes / 1024,
              requests: CONNECTION_LIMITS.requestsPerRun,
              redirects: CONNECTION_LIMITS.redirects,
            })}
          </p>
          <p className="font-mono text-text">{EXAMPLE}</p>
        </section>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("developer.common.cancel")}
          </Button>
          <Button type="submit" isPending={busy}>
            {t("developer.common.save")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

function TestDialog({
  orgSlug,
  connection,
  onClose,
}: {
  orgSlug: string;
  connection: Connection;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [url, setUrl] = useState(`https://${connection.hosts[0]}/`);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<{ status: number; body: string }> | null>(null);
  return (
    <DialogFrame
      title={t("developer.connections.testOf", { name: connection.name })}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setResult(await testConnection(orgSlug, connection.apiName, url).catch(() => NO_ANSWER));
          setBusy(false);
        }}
      >
        <p className="text-sm text-text-muted">{t("developer.connections.testHint")}</p>
        <Labeled label={t("developer.connections.address")}>
          <input
            required
            type="url"
            className={`${controlClass} font-mono`}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </Labeled>
        <Refusal result={result} />
        {result?.ok && (
          <div role="status" className="space-y-2 text-sm text-text">
            <p>{t("developer.connections.status", { status: String(result.value.status) })}</p>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-surface-hover p-3 font-mono">
              {result.value.body}
            </pre>
          </div>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("developer.common.close")}
          </Button>
          <Button type="submit" isPending={busy}>
            {t("developer.connections.send")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}
