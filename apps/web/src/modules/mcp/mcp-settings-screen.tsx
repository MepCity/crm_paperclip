"use client";

import type { AudienceChoice, AudienceChoices } from "@crm/core/audience/model";
import { formatDateTime } from "@crm/core/format";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Modal } from "@/components/ui/modal";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { CopyAddress } from "./copy-address";
import { type McpPageData, matchesTool, type ServerCard, toolDescription } from "./model";
import { ConnectionHelp } from "./server-details";
import { type EditorMode, ServerEditor } from "./server-editor";
import { ServerLogs } from "./server-logs";
import { updateMcpServer } from "./settings-actions";

const tabs = ["overview", "tools", "connection", "logs"] as const;
type Confirmation = "regenerate" | "delete" | "restore";
type Command = Confirmation | "enable" | "disable";

function serverName(server: ServerCard, t: ReturnType<typeof useUiTranslations>) {
  return server.key === "own" ? server.name : t(`mcp.servers.${server.key}.name`);
}

export function McpSettingsScreen({ orgSlug, servers, choices, admin, manager }: McpPageData) {
  const t = useUiTranslations();
  const [open, setOpen] = useState<string>();
  const [creating, setCreating] = useState(false);
  const shown = servers.find(({ id }) => id === open);
  const people = choices?.user ?? [];
  return (
    <section className="flex flex-col gap-5 p-6" aria-labelledby="mcp-settings-title">
      <div className="flex items-start justify-between gap-4">
        <h2 id="mcp-settings-title" className="text-lg font-semibold text-text">
          {t("mcp.title")}
        </h2>
        {manager && <Button onPress={() => setCreating(true)}>{t("mcp.settings.create")}</Button>}
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {servers.map((server) => {
          const { id } = server;
          const description =
            server.key === "own" ? server.description : t(`mcp.servers.${server.key}.text`);
          return (
            <li key={id} className="flex items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Button variant="ghost" onPress={() => setOpen(id)}>
                  {serverName(server, t)}
                </Button>
                {description && (
                  <p className="break-words px-3 text-sm text-text-muted">{description}</p>
                )}
              </div>
              <span className="text-sm">
                {t(server.enabled === false ? "mcp.settings.disabled" : "mcp.settings.enabled")}
              </span>
            </li>
          );
        })}
      </ul>
      {shown && (
        <SettingsDetail
          key={open}
          server={shown}
          orgSlug={orgSlug}
          people={people}
          manager={Boolean(manager)}
          admin={Boolean(admin)}
          onClose={() => setOpen(undefined)}
        />
      )}
      {creating && (
        <ServerEditor
          orgSlug={orgSlug}
          mode="create"
          people={people}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            setOpen(id);
          }}
        />
      )}
    </section>
  );
}

function SettingsDetail({
  server,
  orgSlug,
  people,
  manager,
  admin,
  onClose,
}: {
  server: ServerCard;
  orgSlug: string;
  people: AudienceChoices["user"];
  manager: boolean;
  admin: boolean;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [editor, setEditor] = useState<EditorMode>();
  const [confirm, setConfirm] = useState<Confirmation>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const { id } = server;
  const own = server.key === "own";
  const global = server.key === "global";
  const toggle = server.enabled === false ? "enable" : "disable";
  const command = async (kind: Command) => {
    setBusy(true);
    setProblem("");
    try {
      const answer = await updateMcpServer(orgSlug, { kind, id });
      if (!("id" in answer)) {
        setProblem(answer.status === "error" ? answer.message : t("common.error"));
        return;
      }
      setConfirm(undefined);
      if (kind === "delete") onClose();
      return true;
    } catch {
      setProblem(t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen title={serverName(server, t)} onClose={onClose} className="max-w-5xl">
      <Tabs>
        <TabList aria-label={serverName(server, t)}>
          {tabs.map((tab) => (
            <Tab key={tab} id={tab}>
              {t(tab === "tools" ? "mcp.toolsTitle" : `mcp.settings.${tab}`)}
            </Tab>
          ))}
        </TabList>
        <TabPanel id="overview">
          <div className="flex flex-col gap-4">
            {manager && !global && (
              <div className="self-end">
                <MenuTrigger>
                  <Button variant="secondary" isDisabled={busy}>
                    {t("mcp.settings.more")}
                    <Icons.chevronDown className="ms-2 size-4" aria-hidden />
                  </Button>
                  <Menu placement="bottom end">
                    <MenuItem onAction={() => setEditor(own ? "edit" : "access")}>
                      {t("common.actions.edit")}
                    </MenuItem>
                    <MenuItem onAction={() => void command(toggle)}>
                      {t(`mcp.settings.${toggle}`)}
                    </MenuItem>
                    <MenuItem onAction={() => setConfirm("regenerate")}>
                      {t("mcp.settings.regenerate")}
                    </MenuItem>
                    {own && (
                      <MenuItem onAction={() => setConfirm("delete")}>
                        {t("common.actions.delete")}
                      </MenuItem>
                    )}
                    {!own && (
                      <MenuItem onAction={() => setConfirm("restore")}>
                        {t("mcp.settings.restore")}
                      </MenuItem>
                    )}
                  </Menu>
                </MenuTrigger>
              </div>
            )}
            {problem && !confirm && <Alert variant="danger">{problem}</Alert>}
            {!server.allowed && server.enabled !== false && (
              <Alert variant="warning">{t("mcp.notAllowed")}</Alert>
            )}
            <Overview
              server={server}
              manager={manager}
              people={people}
              onAccess={() => setEditor("access")}
            />
          </div>
        </TabPanel>
        <TabPanel id="tools">
          <CurrentTools
            server={server}
            onManage={manager && !global ? () => setEditor("tools") : undefined}
          />
        </TabPanel>
        <TabPanel id="connection">
          {server.url && <ConnectionHelp name={server.name} url={server.url} />}
        </TabPanel>
        <TabPanel id="logs">
          <ServerLogs orgSlug={orgSlug} id={id} admin={admin} />
        </TabPanel>
      </Tabs>
      <div className="mt-4 flex justify-end">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.close")}
        </Button>
      </div>
      {editor && (
        <ServerEditor
          orgSlug={orgSlug}
          mode={editor}
          server={server}
          people={people}
          onClose={() => setEditor(undefined)}
          onSaved={() => setEditor(undefined)}
        />
      )}
      {confirm && (
        <ConfirmDialog
          isOpen
          onOpenChange={(next) => {
            if (!next) {
              setConfirm(undefined);
              setProblem("");
            }
          }}
          title={t(confirm === "delete" ? "common.actions.delete" : `mcp.settings.${confirm}`)}
          message={t(`mcp.settings.${confirm}Warning`)}
          confirmLabel={t(
            confirm === "delete" ? "common.actions.delete" : "common.actions.confirm",
          )}
          cancelLabel={t("common.actions.cancel")}
          tone={confirm === "delete" ? "danger" : "default"}
          busy={busy}
          errorMessage={problem}
          onConfirm={async () => {
            if (!(await command(confirm))) throw new Error();
          }}
        />
      )}
    </Modal>
  );
}

function Overview({
  server,
  manager,
  people,
  onAccess,
}: {
  server: ServerCard;
  manager: boolean;
  people: readonly AudienceChoice[];
  onAccess: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const description =
    server.key === "own" ? server.description : t(`mcp.servers.${server.key}.about`);
  const selected = new Set(
    server.audience?.filter(({ kind }) => kind === "user").map(({ id }) => id),
  );
  const names = people.filter(({ id }) => selected.has(id)).map(({ name }) => name);
  const who = (person?: string, time?: string | null) =>
    time
      ? t("mcp.settings.byAndWhen", {
          person: person ?? t("mcp.settings.unknown"),
          time: formatDateTime(time, format),
        })
      : t("mcp.settings.unknown");
  return (
    <dl className="grid gap-4 text-sm md:grid-cols-2 [&_dt]:font-semibold">
      {server.url && (
        <div className="md:col-span-2">
          <dt>{t("mcp.url")}</dt>
          <dd className="mt-1 flex items-center gap-2 rounded border border-border px-3 py-1">
            <code className="min-w-0 flex-1 break-all">{server.url}</code>
            <CopyAddress url={server.url} />
          </dd>
        </div>
      )}
      <div className="md:col-span-2">
        <dt>{t("mcp.settings.description")}</dt>
        <dd className="whitespace-pre-wrap break-words">
          {description || t("mcp.settings.unknown")}
        </dd>
      </div>
      <div>
        <dt>{t("mcp.settings.status")}</dt>
        <dd>{t(server.enabled === false ? "mcp.settings.disabled" : "mcp.settings.enabled")}</dd>
      </div>
      <div>
        <dt>{t("mcp.settings.access")}</dt>
        <dd className="flex items-center gap-2">
          {t(server.restricted ? "mcp.settings.selectedUsers" : "mcp.settings.everyone")}
          {manager && server.key === "global" && (
            <Button variant="ghost" onPress={onAccess}>
              {t("common.actions.edit")}
            </Button>
          )}
        </dd>
        {names.length > 0 && <dd className="break-words text-text-muted">{names.join(", ")}</dd>}
      </div>
      <div>
        <dt>{t("mcp.settings.created")}</dt>
        <dd>{who(server.createdBy, server.createdAt)}</dd>
      </div>
      <div>
        <dt>{t("mcp.settings.updated")}</dt>
        <dd>{who(server.updatedBy, server.updatedAt)}</dd>
      </div>
    </dl>
  );
}

function CurrentTools({
  server,
  onManage,
}: {
  server: ServerCard;
  onManage?: (() => void) | undefined;
}) {
  const t = useUiTranslations();
  const [query, setQuery] = useState("");
  const list = server.tools.filter(({ name, title }) =>
    matchesTool(name, title ?? toolDescription(name, t), query),
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <TextField
            label={t("mcp.settings.searchTools")}
            type="search"
            value={query}
            onChange={setQuery}
          />
        </div>
        {onManage && (
          <Button variant="secondary" onPress={onManage}>
            {t("mcp.settings.manage")}
          </Button>
        )}
      </div>
      {server.key === "global" && (
        <p className="text-sm text-text-muted">{t("mcp.settings.globalTools")}</p>
      )}
      {list.length ? (
        <ul className="divide-y divide-border text-sm">
          {list.map(({ name, title }) => (
            <li key={name} className="py-2">
              <code className="font-semibold">{name}</code>
              <p>{toolDescription(name, t) || title}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-text-muted">{t("mcp.settings.noTools")}</p>
      )}
    </div>
  );
}
