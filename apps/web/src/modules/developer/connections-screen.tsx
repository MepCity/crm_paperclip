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
import { SettingsListSearch } from "@/components/settings/list-search";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { RowMenu } from "@/modules/automation-rules/list-parts";
import type { Named } from "@/modules/automation-rules/types";
import { apiNameOf } from "@/modules/functions/details-dialog";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, Moment, NO_ANSWER, Refusal } from "@/modules/functions/shared";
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
const CONNECTION_FILTERS = ["all", "connected", "inactive"] as const;
const toolbarIconClass = "size-(--size-settings-action-height) aria-pressed:bg-primary-subtle";

type Open =
  | { kind: "edit"; connection?: Connection }
  | { kind: "details"; connection: Connection }
  | { kind: "test"; connection: Connection }
  | { kind: "delete"; connection: Connection }
  | null;

/** Places of the reference; one without connections of ours is not available. */
function SideGroup({
  label,
  items,
}: {
  label: string;
  items: readonly { id: string; label: string; count?: number }[];
}) {
  const t = useUiTranslations();
  return (
    <section aria-label={label} className="space-y-1">
      <h3 className="text-(length:--text-settings-connections-group) font-semibold text-text-muted uppercase">
        {label}
      </h3>
      <ul className="text-md">
        {items.map((item) => (
          <li
            key={item.id}
            aria-current={item.count !== undefined ? "page" : undefined}
            title={item.count !== undefined ? undefined : t("common.laterModuleReason")}
            className={`flex min-h-(--size-settings-connections-row) items-center justify-between gap-2 rounded-md px-3 ${
              item.count !== undefined ? "bg-surface font-semibold text-text" : "text-text-muted"
            }`}
          >
            {item.label}
            {item.count !== undefined && <span>{item.count}</span>}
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
  const language = useUiLanguage();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof CONNECTION_FILTERS)[number]>("all");
  const wanted = searchKey(query.trim());
  const shown = connections.filter(
    (item) =>
      (filter === "all" || item.active === (filter === "connected")) &&
      (!wanted ||
        [item.name, item.apiName, item.description].some((text) =>
          searchKey(text).includes(wanted),
        )),
  );
  const [open, setOpen] = useState<Open>(null);
  const [result, setResult] = useState<Result<null> | null>(null);
  return (
    <section
      aria-label={t("developer.connections.title")}
      className="settings-connections flex min-w-0 flex-1 flex-col lg:flex-row"
    >
      <aside className="w-full shrink-0 space-y-4 bg-(--color-settings-nav-active) p-4 lg:w-(--size-settings-connections-sidebar)">
        <h2 className="flex items-center gap-2 text-xl font-semibold text-text">
          <Icons.link aria-hidden className="size-5" />
          {t("developer.connections.title")}
        </h2>
        <SideGroup
          label={t("developer.connections.title")}
          items={[
            {
              id: "mine",
              label: t("developer.connections.places.mine"),
              count: connections.length,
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
      </aside>
      <div className="min-w-0 flex-1 space-y-4 p-(--size-settings-page-inset)">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-(length:--text-settings-title) font-semibold text-text">
            {t("developer.connections.places.mine")}
          </h3>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <PopoverTrigger>
              <Button
                variant="icon"
                size="compact"
                aria-label={t("developer.common.search")}
                className={`${toolbarIconClass} ${wanted ? "bg-primary-subtle text-primary!" : ""}`}
              >
                <Icons.filterSearch aria-hidden className="size-4" />
              </Button>
              <Popover title={t("developer.common.search")} hideTitle placement="bottom end">
                <SettingsListSearch
                  autoFocus
                  label={t("developer.common.search")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </Popover>
            </PopoverTrigger>
            <MenuTrigger>
              <Button
                variant="icon"
                size="compact"
                aria-label={t("developer.connections.filterStatus")}
                className={`${toolbarIconClass} ${filter !== "all" ? "bg-primary-subtle text-primary!" : ""}`}
              >
                <Icons.filter aria-hidden className="size-4" />
              </Button>
              <Menu
                aria-label={t("developer.connections.filterStatus")}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[filter]}
                onAction={(key) => {
                  const selected = CONNECTION_FILTERS.find((id) => id === key);
                  if (selected) setFilter(selected);
                }}
              >
                <MenuItem id="all">{t("common.all")}</MenuItem>
                <MenuItem id="connected">{t("developer.connections.connected")}</MenuItem>
                <MenuItem id="inactive">{t("developer.connections.inactive")}</MenuItem>
              </Menu>
            </MenuTrigger>
            <Button size="settings" onPress={() => setOpen({ kind: "edit" })}>
              {t("developer.connections.create")}
            </Button>
          </div>
        </div>
        <p className="text-sm leading-(--leading-settings-body) text-(--color-settings-description)">
          {t("developer.connections.intro")}
        </p>
        {!ready && (
          <p role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
            {t("developer.connections.notReady")}
          </p>
        )}
        <Refusal result={result} />
        {shown.length ? (
          <ul className="flex flex-wrap gap-4">
            {shown.map((item) => {
              const status = t(
                item.active ? "developer.connections.connected" : "developer.connections.inactive",
              );
              return (
                <li
                  key={item.id}
                  className="flex h-(--size-settings-connection-card-height) w-(--size-settings-connection-card-width) max-w-full flex-col rounded-(--radius-settings-card) border border-border bg-surface"
                >
                  <div
                    aria-hidden
                    className="flex min-h-0 grow flex-col items-center justify-center gap-2 rounded-t-[inherit] bg-(--color-settings-nav-active) px-3"
                  >
                    <span
                      aria-hidden
                      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-avatar font-semibold text-text"
                    >
                      {Array.from(item.name.trim())[0]?.toLocaleUpperCase(language)}
                    </span>
                    <span
                      className="max-w-full truncate text-sm font-semibold text-text"
                      title={item.name}
                    >
                      {item.name}
                    </span>
                  </div>
                  <div className="flex items-start gap-2 p-3">
                    <div className="min-w-0 grow">
                      <p className="truncate text-sm font-semibold text-text" title={item.name}>
                        {item.name}
                      </p>
                      <p
                        className="truncate font-mono text-sm text-text-muted"
                        title={item.apiName}
                      >
                        {item.apiName}
                      </p>
                      <span className="mt-1 inline-flex items-center gap-1" title={status}>
                        <span
                          aria-hidden
                          className={`size-2 rounded-full ${item.active ? "bg-success" : "bg-text-muted"}`}
                        />
                        <span className="sr-only">{status}</span>
                      </span>
                    </div>
                    <RowMenu
                      name={item.name}
                      actions={[
                        {
                          id: "details",
                          label: t("developer.connections.details"),
                          onAction: () => setOpen({ kind: "details", connection: item }),
                        },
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
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-4 text-sm text-text-muted">
            {t(
              connections.length ? "developer.connections.noMatch" : "developer.connections.empty",
            )}
          </p>
        )}
      </div>
      {open?.kind === "details" && (
        <ConnectionDetails
          connection={open.connection}
          users={users}
          onClose={() => setOpen(null)}
        />
      )}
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

function ConnectionDetails({
  connection,
  users,
  onClose,
}: {
  connection: Connection;
  users: readonly Named[];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  return (
    <DialogFrame title={connection.name} onClose={onClose}>
      {connection.description && (
        <p className="text-sm text-text-muted">{connection.description}</p>
      )}
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-semibold">{t("developer.connections.linkName")}</dt>
          <dd className="wrap-anywhere font-mono">{connection.apiName}</dd>
        </div>
        <div>
          <dt className="font-semibold">{t("developer.connections.signIn")}</dt>
          <dd>{t(`developer.connections.kinds.${connection.kind}`)}</dd>
        </div>
        <div>
          <dt className="font-semibold">{t("developer.connections.hosts")}</dt>
          <dd>
            {connection.hosts.map((host) => (
              <span key={host} className="block wrap-anywhere font-mono">
                {host}
              </span>
            ))}
          </dd>
        </div>
        <div>
          <dt className="font-semibold">{t("developer.connections.lastUse")}</dt>
          <dd>
            {connection.lastUsedAt ? (
              <>
                <Moment at={connection.lastUsedAt} />
                <span className="block text-text-muted">
                  {connection.lastStatus === null
                    ? t("developer.connections.noAnswer")
                    : t("developer.connections.status", { status: String(connection.lastStatus) })}
                </span>
              </>
            ) : (
              t("developer.connections.never")
            )}
          </dd>
        </div>
        <div>
          <dt className="font-semibold">{t("developer.common.modified")}</dt>
          <dd>
            {users.find(({ id }) => id === connection.updatedBy)?.name ??
              t("developer.common.unknown")}
            <span className="block text-text-muted">
              {formatDateTime(connection.updatedAt, format)}
            </span>
          </dd>
        </div>
      </dl>
      <div className="flex justify-end">
        <Button variant="secondary" onPress={onClose}>
          {t("developer.common.close")}
        </Button>
      </div>
    </DialogFrame>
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
